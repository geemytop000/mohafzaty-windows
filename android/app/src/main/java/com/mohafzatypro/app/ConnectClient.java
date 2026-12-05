package com.mohafzatypro.app;

import android.content.Context;

import com.mohafzatypro.app.store.PendingStore;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;

/**
 * Sends parsed fields straight to Firestore with the phone's own login. There is no server of ours in
 * between: the Firestore security rules check every write. It never sends message text: the queue it reads
 * holds fields only, and PendingStore refuses a body. Not paired, or Firebase not configured: nothing leaves
 * the phone at all.
 *
 * The write set is the same one ui/connectWrites.mjs builds for the web app: the record, its expiry entry,
 * its audit entry, the personal block (when there is one) and the duplicate-reference key, in ONE atomic commit.
 * Keep the two in step; test/firebase-rules.test.js runs the real rules against the JS version.
 */
public final class ConnectClient {
    private static final long DAY = 86400000L;
    /** Up to 30 days, never more: the rules refuse an expiry later than server time + 30 days. */
    private static final long RETENTION_MS = 30 * DAY - 10 * 60000L;
    private static final String POLICY = "autosave-v1";
    private static String idToken, idUid, signedBinding;
    private static long idTokenExpiresAt;

    private ConnectClient() {}

    /** Why the last send failed, as a short code the screen turns into words. Never any record content. */
    private static volatile String lastReason = "";
    static String reasonFor(int code) {
        if (code == 200) return "";
        if (code == 409) return "conflict_retry";
        if (code == -1) return "network";
        if (code == 401) return "signin";
        if (code == 403) return "denied";
        if (code == 400) return "rejected";
        if (code == 404) return "missing";
        if (code == 429) return "busy";
        if (code >= 500) return "server";
        return "http_" + code;
    }

    // ---------- HTTP ----------

    private static JSONObject http(String method, String url, String bearer, JSONObject body) throws Exception {
        HttpURLConnection conn = (HttpURLConnection) new URL(url).openConnection();
        try {
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setRequestMethod(method);
            if (bearer != null) conn.setRequestProperty("authorization", "Bearer " + bearer);
            if (body != null) {
                conn.setDoOutput(true);
                conn.setRequestProperty("content-type", "application/json; charset=utf-8");
                try (OutputStream os = conn.getOutputStream()) { os.write(body.toString().getBytes("UTF-8")); }
            }
            int code = conn.getResponseCode();
            InputStream in = code >= 400 ? conn.getErrorStream() : conn.getInputStream();
            StringBuilder sb = new StringBuilder();
            if (in != null) { byte[] buf = new byte[4096]; for (int n; (n = in.read(buf)) != -1;) sb.append(new String(buf, 0, n, "UTF-8")); in.close(); }
            JSONObject o = sb.length() == 0 ? new JSONObject() : new JSONObject(sb.toString());
            o.put("_status", code);
            o.put("_serverTimeMs", conn.getDate());
            return o;
        } finally { conn.disconnect(); }
    }

    private static String docs(String project) { return "https://firestore.googleapis.com/v1/projects/" + project + "/databases/(default)/documents"; }
    private static String docs(Context c) { return docs(FirebaseConfig.projectId(c)); }
    private static String docName(String project, String path) { return "projects/" + project + "/databases/(default)/documents/" + path; }
    private static String docName(Context c, String path) { return docName(FirebaseConfig.projectId(c), path); }
    private static String orgPrefix(boolean walletQr) { return walletQr ? "qrWalletOrgs/" : "orgs/"; }
    private static String orgPrefix(Context c) { return orgPrefix(CaptureState.walletQr(c)); }
    private static boolean validOrg(String org, boolean walletQr) {
        return org != null && org.matches(walletQr ? "[A-Za-z0-9_-]{1,128}~[A-Za-z0-9_-]{1,64}" : "[A-Za-z0-9_-]{1,64}");
    }

    // ---------- Auth ----------

    private static volatile String signInReason = "signin";
    private static synchronized boolean signIn(Context c) throws Exception {
        String binding = CaptureState.binding(c);
        if (idToken != null && binding.equals(signedBinding)
                && System.currentTimeMillis() < idTokenExpiresAt - 60000) return true;
        String key = FirebaseConfig.apiKey(c), email = CaptureState.deviceEmail(c), pass = CaptureState.devicePassword(c);
        if (key == null || email == null || pass == null) { signInReason = "not_paired"; return false; }
        JSONObject b = new JSONObject().put("email", email).put("password", pass).put("returnSecureToken", true);
        JSONObject r = http("POST", "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + key, null, b);
        if (r.optInt("_status") != 200) { idToken = null; signInReason = "signin"; return false; }
        if (!binding.equals(CaptureState.binding(c))) { signInReason = "not_paired"; return false; }
        signedBinding = binding;
        idToken = r.getString("idToken");
        idUid = r.getString("localId");
        idTokenExpiresAt = System.currentTimeMillis() + Long.parseLong(r.optString("expiresIn", "3600")) * 1000L;
        return true;
    }

    private static final long CONTACT_OK_INTERVAL_MS = 5 * 60000L;
    private static final long CONTACT_RETRY_INTERVAL_MS = 20000L;
    private static long contactTick = -1;
    private static String contactBinding = "";
    private static boolean contactAccepted;
    private static int contactRetries;
    private static Runnable contactRetry;
    private static final android.os.Handler contactTimer = new android.os.Handler(android.os.Looper.getMainLooper());

    /** Retry only the connection signal, never the transaction queue. */
    private static void scheduleContactRetry(Context c, String binding, String reason) {
        if (!binding.equals(contactBinding) || !binding.equals(CaptureState.binding(c))) return;
        long wait = CaptureContactRetry.delay(reason, contactRetries);
        if (wait <= 0 || contactRetry != null) return;
        final Context app = c.getApplicationContext();
        contactRetry = new Runnable() {
            @Override public void run() {
                synchronized (ConnectClient.class) {
                    if (contactRetry != this) return;
                    contactRetry = null;
                    if (!binding.equals(contactBinding) || !binding.equals(CaptureState.binding(app))) return;
                    contactRetries++;
                }
                new Thread(() -> reportCaptureContact(app, binding), "capture-contact-retry").start();
            }
        };
        contactTimer.postDelayed(contactRetry, wait);
    }

    private static void stopContactRetry() {
        if (contactRetry == null) return;
        contactTimer.removeCallbacks(contactRetry);
        contactRetry = null;
    }

    private static void saveContactOutcome(Context c, String binding, String reason) {
        if (!binding.equals(CaptureState.binding(c))) return;
        android.content.SharedPreferences sp = c.getSharedPreferences("connect-sync", Context.MODE_PRIVATE);
        android.content.SharedPreferences.Editor e = sp.edit().putString("contactBinding", binding)
                .putString("contactReason", reason).putLong("contactAttemptAt", System.currentTimeMillis());
        if (reason.isEmpty()) e.putLong("contactAt", System.currentTimeMillis());
        else if (!binding.equals(sp.getString("contactBinding", ""))) e.remove("contactAt");
        e.apply();
        if (reason.isEmpty()) {
            stopContactRetry();
            contactRetries = 0;
        } else scheduleContactRetry(c, binding, reason);
    }

    /** A scoped health signal only. Retrying contact does not repeat any receipt upload. */
    private static void reportCaptureContact(Context c) { reportCaptureContact(c, null); }

    private static synchronized void reportCaptureContact(Context c, String expectedBinding) {
        if (!"com.mohafzatypro.app".equals(c.getPackageName())
                || !"paired".equals(CaptureState.pairState(c))) return;
        final String binding = CaptureState.binding(c);
        final String org = CaptureState.orgId(c);
        if (binding.isEmpty() || (expectedBinding != null && !binding.equals(expectedBinding))
                || !validOrg(org, CaptureState.walletQr(c))) return;
        final long tick = android.os.SystemClock.elapsedRealtime();
        if (binding.equals(contactBinding) && contactTick >= 0 &&
                tick - contactTick < (contactAccepted ? CONTACT_OK_INTERVAL_MS : CONTACT_RETRY_INTERVAL_MS)) return;
        stopContactRetry();
        if (!binding.equals(contactBinding)) contactRetries = 0;
        contactTick = tick;
        contactBinding = binding;
        contactAccepted = false;
        try {
            if (!signIn(c)) { saveContactOutcome(c, binding, "signin"); return; }
            if (!binding.equals(CaptureState.binding(c))) return;
            boolean walletQr = CaptureState.walletQr(c);
            String project = FirebaseConfig.projectId(c, walletQr), uid = idUid, token = idToken;
            if (project == null || uid == null || !uid.matches("[A-Za-z0-9_-]{1,128}")
                    || !binding.equals(CaptureState.binding(c))) return;
            String contact = walletQr ? "/deviceHealth/" + uid : "/captureHealth/latest";
            String name = docName(project, orgPrefix(walletQr) + org + contact);
            JSONObject write = new JSONObject()
                    .put("update", new JSONObject().put("name", name).put("fields",
                        fields(new JSONObject().put("deviceUid", uid))))
                    .put("updateTransforms", new JSONArray().put(new JSONObject()
                        .put("fieldPath", "at").put("setToServerValue", "REQUEST_TIME")));
            int result = commit(project, token, java.util.Collections.singletonList(write));
            contactAccepted = result == 200;
            saveContactOutcome(c, binding, reasonFor(result));
        } catch (Exception ignored) { saveContactOutcome(c, binding, "network"); }
    }

    // ---------- Firestore values ----------

    private static final JSONObject SERVER_TIME_MARK = new JSONObject();

    static JSONObject val(Object v) throws Exception {
        if (v == null || v == JSONObject.NULL) return new JSONObject().put("nullValue", JSONObject.NULL);
        if (v instanceof Boolean) return new JSONObject().put("booleanValue", v);
        if (v instanceof Integer || v instanceof Long) return new JSONObject().put("integerValue", String.valueOf(((Number) v).longValue()));
        if (v instanceof Double || v instanceof Float) {
            double d = ((Number) v).doubleValue();
            if (d == Math.rint(d) && Math.abs(d) < 9e15) return new JSONObject().put("integerValue", String.valueOf((long) d));
            return new JSONObject().put("doubleValue", d);
        }
        if (v instanceof String) return new JSONObject().put("stringValue", v);
        if (v instanceof Date) return new JSONObject().put("timestampValue", iso(((Date) v).getTime()));
        if (v instanceof JSONArray) {
            JSONArray in = (JSONArray) v, out = new JSONArray();
            for (int i = 0; i < in.length(); i++) out.put(val(in.get(i)));
            return new JSONObject().put("arrayValue", new JSONObject().put("values", out));
        }
        if (v instanceof JSONObject) return new JSONObject().put("mapValue", new JSONObject().put("fields", fields((JSONObject) v)));
        return new JSONObject().put("stringValue", String.valueOf(v));
    }

    static JSONObject fields(JSONObject o) throws Exception {
        JSONObject f = new JSONObject();
        Iterator<String> it = o.keys();
        while (it.hasNext()) { String k = it.next(); f.put(k, val(o.get(k))); }
        return f;
    }

    private static String iso(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }

    /** A create-only (or update) write; serverTimeFields get the server's request time, as the rules require. */
    private static JSONObject write(Context c, String path, JSONObject data, boolean exists, String... serverTimeFields) throws Exception {
        return write(FirebaseConfig.projectId(c), path, data, exists, serverTimeFields);
    }

    private static JSONObject write(String project, String path, JSONObject data, boolean exists, String... serverTimeFields) throws Exception {
        JSONObject w = new JSONObject();
        w.put("update", new JSONObject().put("name", docName(project, path)).put("fields", fields(data)));
        w.put("currentDocument", new JSONObject().put("exists", exists));
        if (serverTimeFields.length > 0) {
            JSONArray t = new JSONArray();
            for (String f : serverTimeFields) t.put(new JSONObject().put("fieldPath", f).put("setToServerValue", "REQUEST_TIME"));
            w.put("updateTransforms", t);
        }
        return w;
    }

    private static int commit(Context c, List<JSONObject> writes) throws Exception {
        return commit(FirebaseConfig.projectId(c), idToken, writes);
    }

    private static int commit(String project, String token, List<JSONObject> writes) throws Exception {
        JSONArray arr = new JSONArray();
        for (JSONObject w : writes) arr.put(w);
        JSONObject r = http("POST", docs(project) + ":commit", token, new JSONObject().put("writes", arr));
        return r.optInt("_status");
    }

    /** Reads one document's fields as a plain JSON object, or null when it does not exist. */
    private static JSONObject read(Context c, String path) throws Exception {
        JSONObject r = http("GET", docs(c) + "/" + path, idToken, null);
        if (r.optInt("_status") != 200) return null;
        JSONObject f = r.optJSONObject("fields");
        JSONObject out = new JSONObject();
        if (f == null) return out;
        Iterator<String> it = f.keys();
        while (it.hasNext()) { String k = it.next(); out.put(k, plain(f.getJSONObject(k))); }
        return out;
    }

    private static Object plain(JSONObject v) throws Exception {
        if (v.has("integerValue")) return Long.parseLong(v.getString("integerValue"));
        if (v.has("doubleValue")) return v.getDouble("doubleValue");
        if (v.has("booleanValue")) return v.getBoolean("booleanValue");
        if (v.has("stringValue")) return v.getString("stringValue");
        if (v.has("timestampValue")) return v.getString("timestampValue");
        if (v.has("arrayValue")) {
            JSONArray in = v.getJSONObject("arrayValue").optJSONArray("values"), out = new JSONArray();
            if (in != null) for (int i = 0; i < in.length(); i++) out.put(plain(in.getJSONObject(i)));
            return out;
        }
        if (v.has("mapValue")) {
            JSONObject f = v.getJSONObject("mapValue").optJSONObject("fields"), out = new JSONObject();
            if (f != null) { Iterator<String> it = f.keys(); while (it.hasNext()) { String k = it.next(); out.put(k, plain(f.getJSONObject(k))); } }
            return out;
        }
        return JSONObject.NULL;
    }

    // ---------- Pairing ----------

    static String sha256(String s) throws Exception {
        byte[] d = MessageDigest.getInstance("SHA-256").digest(s.getBytes("UTF-8"));
        StringBuilder sb = new StringBuilder();
        for (byte b : d) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    /**
     * The Firestore document id for a record. The rules require a 64-character lowercase hex id. The capture key the
     * engine produces is 32 hex characters (WalletParse.key), so the id is its SHA-256: deterministic, so the same
     * message from any path is the same record, and always 64 hex. A key that is already 64 hex is used as is.
     * Returns null for anything that is not hex.
     */
    static String docId(String key) {
        try {
            if (key == null) return null;
            if (key.matches("[0-9a-f]{64}")) return key;
            if (key.matches("[0-9a-f]{16,128}")) return sha256(key);
            return null;
        } catch (Exception e) { return null; }
    }

    /**
     * Pairs this phone with a shop from the QR the shop screen shows: makes the phone's own login with a random
     * password, then redeems the one-time code and joins as a device, in one atomic commit. Returns true on success.
     */
    public static boolean pair(Context c, String orgId, String code) { return "ok".equals(pairWithReason(c, orgId, code, null)); }

    /**
     * Same pairing, with a reason for the screen: ok | bad_code | wrong_project | wrong_shop | not_configured | code_refused | network.
     * The QR also carries the project id; a QR for another project is refused before anything is sent.
     */
    public static synchronized String pairWithReason(Context c, String orgId, String code, String project) {
        return pairWithReason(c, orgId, code, project, null);
    }

    static synchronized String pairWithReason(Context c, String orgId, String code, String project, String deviceVerifier) {
        try {
            String walletProject = FirebaseConfig.projectId(c, true);
            boolean walletQr = walletProject != null && walletProject.equals(project);
            String target = FirebaseConfig.projectId(c, walletQr);
            String key = FirebaseConfig.apiKey(c, walletQr);
            if (target == null || key == null) return "not_configured";
            if (project != null && !project.equals(target)) return "wrong_project";
            if (!validOrg(orgId, walletQr) || code == null || !code.matches(walletQr ? "[0-9a-f]{64}" : "[0-9a-f]{32}")) return "bad_code";
            if (deviceVerifier != null && (!walletQr || !deviceVerifier.matches("[0-9a-f]{64}"))) return "bad_code";
            String currentOrg = CaptureState.orgId(c);
            if (currentOrg != null && (!currentOrg.equals(orgId) || CaptureState.walletQr(c) != walletQr)) return "wrong_shop";
            SecureRandom rnd = new SecureRandom();
            byte[] pw = new byte[24], id = new byte[8];
            rnd.nextBytes(pw); rnd.nextBytes(id);
            StringBuilder p = new StringBuilder(), i = new StringBuilder();
            for (byte b : pw) p.append(String.format("%02x", b));
            for (byte b : id) i.append(String.format("%02x", b));
            String email = "dev-" + i + "@devices.mohafzaty.app", password = p.toString();
            JSONObject r = http("POST", "https://identitytoolkit.googleapis.com/v1/accounts:signUp?key=" + key, null,
                    new JSONObject().put("email", email).put("password", password).put("returnSecureToken", true));
            if (r.optInt("_status") != 200) return "network";
            String token = r.getString("idToken"), uid = r.getString("localId");
            long signupExpiresAt = System.currentTimeMillis() + r.optLong("expiresIn", 3600L) * 1000L;
            final String org = orgPrefix(walletQr) + orgId;
            String hash = sha256(code);
            List<JSONObject> w = new ArrayList<>();
            // redeem: the pairing doc goes from unused to used by this phone, and the device membership is created
            JSONObject redeem = new JSONObject();
            JSONObject pairFields = new JSONObject().put("usedBy", val(uid));
            JSONArray pairMask = new JSONArray().put("usedBy");
            if (walletQr) { pairFields.put("proof", val(code)); pairMask.put("proof"); }
            if (deviceVerifier != null) { pairFields.put("deviceProof", val(deviceVerifier)); pairMask.put("deviceProof"); }
            redeem.put("update", new JSONObject().put("name", docName(target, org + "/pairings/" + hash))
                    .put("fields", pairFields));
            redeem.put("updateMask", new JSONObject().put("fieldPaths", pairMask));
            redeem.put("currentDocument", new JSONObject().put("exists", true));
            w.add(redeem);
            String label = (android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL).trim();
            if (label.length() > 40) label = label.substring(0, 40);
            JSONObject m = new JSONObject().put("role", "device").put("pairingId", hash).put("label", label);
            w.add(write(target, org + "/members/" + uid, m, false, "joinedAt"));
            int st = commit(target, token, w);
            if (st != 200) return (st == 400 || st == 403 || st == 404 || st == 409) ? "code_refused" : "network";
            CaptureState.setDevice(c, orgId, email, password, walletQr);
            // The same device token just completed pairing. Reuse it rather than
            // requiring a second sign-in to report the very first connection.
            signedBinding = CaptureState.binding(c);
            idToken = token;
            idUid = uid;
            idTokenExpiresAt = signupExpiresAt;
            CaptureState.markPaired(c);
            // Both QR and direct pairing must send a first contact, even with an empty queue.
            syncSoon(c);
            return "ok";
        } catch (Exception e) {
            return "network";
        }
    }

    /**
     * Asks the server whether this phone is still an active member. A revoked flag, or a missing member or login,
     * means revoked. Offline or a server error leaves the last known state. Blocks: call it off the UI thread.
     */
    public static synchronized void refreshPairState(Context c) {
        try {
            String binding = CaptureState.binding(c);
            String org = CaptureState.orgId(c);
            if (binding.isEmpty() || org == null || !signIn(c) || !binding.equals(signedBinding)) return;
            JSONObject response = http("GET", docs(c) + "/" + orgPrefix(c) + org + "/members/" + idUid, idToken, null);
            int status = response.optInt("_status");
            if (status == 404) { CaptureState.setPairState(c, binding, "revoked"); return; }
            if (status != 200) return; // a transient HTTP failure is not evidence of revocation
            JSONObject fields = response.optJSONObject("fields");
            JSONObject revoked = fields == null ? null : fields.optJSONObject("revoked");
            CaptureState.setPairState(c, binding, revoked != null && revoked.optBoolean("booleanValue") ? "revoked" : "paired");
        } catch (Exception ignored) { }
    }

    // ---------- Submit ----------

    /** Returns 200 when the record is stored (or was already), or the failing status, or -1 when not paired or offline. */
    private static synchronized int submit(Context c, JSONObject entry, boolean allowAuto) {
        try {
            if (!CaptureState.configured(c) || FirebaseConfig.projectId(c) == null) { lastReason = "not_paired"; return -1; }
            if ("revoked".equals(CaptureState.pairState(c))) { lastReason = "revoked"; return -1; }   // the shop removed this phone: keep the queue, send nothing
            final String binding = CaptureState.binding(c);
            final String org = CaptureState.orgId(c);
            if (binding.isEmpty() || !binding.equals(entry.optString("binding"))) {
                lastReason = "scope_unverified";
                return -1;
            }
            if (!signIn(c)) { lastReason = signInReason; return -1; }
            if (org == null || !binding.equals(CaptureState.binding(c)) || !binding.equals(signedBinding)) {
                lastReason = "scope_unverified";
                return -1;
            }
            // a stub for an unreadable message can never auto-commit: it always lands as needing review
            boolean stub = entry.optBoolean("stub");
            JSONObject first = send(c, org, entry, allowAuto && !stub, System.currentTimeMillis());
            int code = first.optInt("status");
            JSONObject committed = first;
            if ((code == 403 || code == 409) && alreadyStored(c, org, entry.optString("key"))) code = 200;
            if (code == 403 || code == 409) {
                // Confirm that the current member can read the shop before attempting a review-only retry.
                JSONObject shop = http("GET", docs(c) + "/" + orgPrefix(c) + org, idToken, null);
                if (shop.optInt("_status") == 200) {
                    JSONObject fields = shop.optJSONObject("fields");
                    JSONObject flagsField = fields == null ? null : fields.optJSONObject("flags");
                    JSONObject flagMap = flagsField == null ? null : flagsField.optJSONObject("mapValue");
                    JSONObject flags = flagMap == null ? null : flagMap.optJSONObject("fields");
                    JSONObject connect = flags == null ? null : flags.optJSONObject("connect");
                    if (connect != null && !connect.optBoolean("booleanValue", false)) {
                        lastReason = "connect_disabled";
                        return 403;
                    }
                    long serverTime = shop.optLong("_serverTimeMs");
                    if (serverTime <= 0) serverTime = System.currentTimeMillis();
                    // Use server time for retention only. The original transaction and capture times stay intact.
                    committed = send(c, org, entry, false, serverTime);
                    code = committed.optInt("status");
                    if ((code == 403 || code == 409) && alreadyStored(c, org, entry.optString("key"))) code = 200;
                } else if (shop.optInt("_status") == 403 || shop.optInt("_status") == 404) {
                    lastReason = "membership_unavailable";
                    return 403;
                }
            }
            if (code == 200) {
                // A conflict alone does not prove this exact record exists.
                PendingStore.remove(c, entry.optString("id"));
                CaptureState.bump(c, "submitted");
                JSONObject summary = entry.optJSONObject("summary");
                if (binding.equals(CaptureState.binding(c))
                        && CaptureArrival.qualifies(committed.optInt("status"), committed.optString("itemStatus"),
                            stub, summary == null ? "" : summary.optString("kind"),
                            summary == null ? "" : summary.optString("direction"))) {
                    CaptureNotice.arrived(c);
                }
                lastReason = "";
                return 200;
            }
            CaptureState.bump(c, "failed");
            lastReason = reasonFor(code);
            return code;
        } catch (Exception e) {
            CaptureState.bump(c, "failed");
            lastReason = "network";
            return -1;
        }
    }

    /**
     * Sending a record that is already on the server is refused by the rules as an update (403), not as a conflict, so
     * the phone cannot tell it from a real refusal by the status alone. A device may read its own record, so a
     * successful read of it means "already stored": the queue entry is done.
     */
    private static boolean alreadyStored(Context c, String org, String localKey) {
        try {
            String id = docId(localKey);
            if (id == null) return false;
            JSONObject r = http("GET", docs(c) + "/" + orgPrefix(c) + org + "/items/" + id, idToken, null);
            return r.optInt("_status") == 200;
        } catch (Exception e) { return false; }
    }

    // Android optString() turns JSONObject.NULL into the literal "null".
    // Missing hashes must not create phantom reference or known-number lookups.
    private static String optionalHash(JSONObject summary, String field) {
        Object value = summary.opt(field);
        return value instanceof String ? (String) value : "";
    }

    private static JSONObject send(Context c, String orgId, JSONObject entry, boolean allowAuto, long retentionBaseMs) throws Exception {
        String key = docId(entry.optString("key"));
        JSONObject summary = entry.optJSONObject("summary"), priv = entry.optJSONObject("private");
        if (summary == null || key == null) return new JSONObject().put("status", 400).put("itemStatus", "");
        for (String f : new String[]{"rawText", "text", "body", "message"}) if (summary.has(f)) return new JSONObject().put("status", 400).put("itemStatus", "");
        long now = System.currentTimeMillis();
        String base = orgPrefix(c) + orgId;
        String ref = optionalHash(summary, "refHash");
        String refKey = ref.isEmpty() ? null : ref + "_" + summary.optString("kind");
        JSONObject refDoc = refKey == null ? null : read(c, base + "/refs/" + refKey);

        JSONObject privateBlock = new JSONObject();
        boolean hasPrivate = false;
        if (priv != null) {
            for (String f : new String[]{"counterpartyName", "counterpartyPhone", "walletPhone", "reference"}) {
                Object v = priv.opt(f);
                if (v instanceof String && !((String) v).isEmpty()) {
                    privateBlock.put(f, v);
                    hasPrivate = true;
                } else privateBlock.put(f, JSONObject.NULL);
            }
            // The new balance belongs only in the Wallet project's restricted private block.
            Object balance = priv.opt("balanceAfterMinor");
            if (CaptureState.walletQr(c) && balance instanceof Number) {
                double n = ((Number) balance).doubleValue();
                if (n >= 0 && n <= 100000000000L && n == Math.rint(n)) {
                    privateBlock.put("balanceAfterMinor", (long) n);
                    hasPrivate = true;
                }
            }
        }
        String status = "Pending Review", gate = "review";
        JSONObject conflict = null, decisionsOne = null;
        boolean auto = false, useUsage = false;
        long dayCount = 0, dayAmount = 0;
        String day = dayId(now);
        JSONObject usage = null;
        long amount = summary.optLong("amountMinor");

        if (refDoc != null) {
            status = "Conflict"; gate = "conflict";
            conflict = new JSONObject().put("with", refDoc.optString("itemId")).put("reason", "same_reference")
                    .put("strength", "strong").put("evidence", "refHash");
        } else if (allowAuto && !ref.matches("[a-f0-9]{32}")) {
            gate = "missing_reference";
        } else if (allowAuto) {
            JSONObject settings = read(c, base + "/settings/autosave");
            usage = read(c, base + "/usage/" + day);
            if (usage != null) { dayCount = usage.optLong("count"); dayAmount = usage.optLong("amountMinor"); }
            String hash = optionalHash(summary, "counterpartyHash");
            boolean known = !hash.isEmpty() && read(c, base + "/knownNumbers/" + hash) != null;
            gate = gate(settings, summary, known, dayCount, dayAmount, amount);
            if ("allowed".equals(gate)) {
                status = "Reviewed"; auto = true; useUsage = true;
                decisionsOne = new JSONObject().put("by", "auto-save").put("from", "Pending Review").put("to", "Reviewed")
                        .put("at", now).put("note", "auto-save").put("reasonCode", JSONObject.NULL);
            }
        }

        Date exp = new Date(retentionBaseMs + RETENTION_MS);
        JSONObject item = new JSONObject();
        item.put("orgId", orgId).put("deviceUid", idUid).put("version", 1).put("status", status);
        item.put("conflict", conflict == null ? JSONObject.NULL : conflict);
        item.put("matchedOpId", JSONObject.NULL).put("duplicateOf", JSONObject.NULL).put("duplicates", new JSONArray());
        item.put("decisions", decisionsOne == null ? new JSONArray() : new JSONArray().put(decisionsOne));
        item.put("autoCommitted", auto).put("autoGate", gate).put("autoPolicyVersion", auto ? POLICY : JSONObject.NULL);
        item.put("idemKey", key).put("summary", summary).put("hasPrivate", hasPrivate);
        item.put("privateErasedAt", JSONObject.NULL).put("receivedAtMs", now).put("expiresAt", exp);

        List<JSONObject> w = new ArrayList<>();
        w.add(write(c, base + "/items/" + key, item, false, "createdAt"));
        if (hasPrivate) w.add(write(c, base + "/items/" + key + "/private/block", privateBlock, false));
        JSONObject ex = new JSONObject().put("expiresAt", exp).put("hasPrivate", hasPrivate)
                .put("refKey", refKey != null && refDoc == null ? refKey : JSONObject.NULL);
        w.add(write(c, base + "/expiry/" + key, ex, false));
        JSONObject audit = new JSONObject().put("uid", idUid).put("orgId", orgId).put("action", auto ? "auto_commit" : "submit")
                .put("id", key).put("status", status).put("gate", gate)
                .put("ruleId", summary.has("ruleId") ? summary.get("ruleId") : JSONObject.NULL)
                .put("policyVersion", auto ? POLICY : JSONObject.NULL);
        w.add(write(c, base + "/audit/" + key + "_1", audit, false, "at"));
        if (refKey != null && refDoc == null) {
            w.add(write(c, base + "/refs/" + refKey, new JSONObject().put("itemId", key).put("expiresAt", exp), false));
        }
        if (useUsage) {
            JSONObject u = new JSONObject().put("count", dayCount + 1).put("amountMinor", dayAmount + amount).put("lastItemId", key);
            w.add(write(c, base + "/usage/" + day, u, usage != null));
        }
        return new JSONObject().put("status", commit(c, w)).put("itemStatus", status);
    }

    private static String dayId(long ms) {
        SimpleDateFormat f = new SimpleDateFormat("yyyyMMdd", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(ms));
    }

    /** The same gates as src/autoSave.js; the rules re-check every one of them at commit time. */
    private static String gate(JSONObject st, JSONObject s, boolean known, long dayCount, long dayAmount, long amount) {
        if (st == null || !st.optBoolean("enabled") || !POLICY.equals(st.optString("policyVersion"))) return "setting_disabled";
        if ("tolerant".equals(s.optString("ruleId"))) return "tolerant_rule";
        if ("unknown".equals(s.optString("kind")) || "none".equals(s.optString("direction"))) return "unknown_kind";
        if (!"high".equals(s.optString("confidenceBand")) || s.optDouble("confidence", 0) < 90) return "low_confidence";
        if ("unknown".equals(s.optString("provider"))) return "unknown_provider";
        JSONArray flags = s.optJSONArray("scamFlags");
        if (flags != null && flags.length() > 0) return "scam_guard";
        JSONArray dirs = st.optJSONArray("directions");
        boolean dirOk = false;
        if (dirs != null) for (int i = 0; i < dirs.length(); i++) if (s.optString("direction").equals(dirs.optString(i))) dirOk = true;
        if (!dirOk) return "direction_not_allowed";
        if (amount > st.optLong("amountCapMinor")) return "amount_above_cap";
        if (st.optBoolean("knownNumbersOnly") && !known) return "unknown_counterparty";
        if (dayCount + 1 > st.optLong("dailyCountCap")) return "daily_count_cap";
        if (dayAmount + amount > st.optLong("dailyAmountCapMinor")) return "daily_amount_cap";
        return "allowed";
    }

    // ---------- Retention ----------

    /**
     * Deletes records whose 30 days are up. The rules already refuse to fetch them or their personal block from the
     * second they expire; this is the physical delete, and it runs whenever the phone syncs.
     */
    public static synchronized void purgeExpired(Context c) {
        try {
            String binding = CaptureState.binding(c);
            String orgId = CaptureState.orgId(c);
            if (binding.isEmpty() || orgId == null || !signIn(c) || !binding.equals(signedBinding)) return;
            String base = orgPrefix(c) + orgId;
            JSONObject q = new JSONObject().put("structuredQuery", new JSONObject()
                    .put("from", new JSONArray().put(new JSONObject().put("collectionId", "expiry")))
                    .put("where", new JSONObject().put("fieldFilter", new JSONObject()
                            .put("field", new JSONObject().put("fieldPath", "expiresAt")).put("op", "LESS_THAN_OR_EQUAL")
                            .put("value", new JSONObject().put("timestampValue", iso(System.currentTimeMillis())))))
                    .put("limit", 50));
            HttpURLConnection conn = (HttpURLConnection) new URL(docs(c) + "/" + base + ":runQuery").openConnection();
            JSONArray rows;
            try {
                conn.setRequestMethod("POST"); conn.setDoOutput(true); conn.setConnectTimeout(8000); conn.setReadTimeout(12000);
                conn.setRequestProperty("authorization", "Bearer " + idToken);
                conn.setRequestProperty("content-type", "application/json; charset=utf-8");
                try (OutputStream os = conn.getOutputStream()) { os.write(q.toString().getBytes("UTF-8")); }
                if (conn.getResponseCode() != 200) return;
                StringBuilder sb = new StringBuilder();
                InputStream in = conn.getInputStream();
                byte[] buf = new byte[4096]; for (int n; (n = in.read(buf)) != -1;) sb.append(new String(buf, 0, n, "UTF-8"));
                rows = new JSONArray(sb.toString());
            } finally { conn.disconnect(); }
            for (int i = 0; i < rows.length(); i++) {
                JSONObject d = rows.getJSONObject(i).optJSONObject("document");
                if (d == null) continue;
                String name = d.getString("name");
                String id = name.substring(name.lastIndexOf('/') + 1);
                JSONObject f = d.optJSONObject("fields");
                boolean hasPrivate = f != null && f.has("hasPrivate") && f.getJSONObject("hasPrivate").optBoolean("booleanValue");
                String refKey = f != null && f.has("refKey") ? f.getJSONObject("refKey").optString("stringValue", "") : "";
                JSONArray dels = new JSONArray();
                if (hasPrivate) dels.put(docName(c, base + "/items/" + id + "/private/block"));
                dels.put(docName(c, base + "/items/" + id));
                if (!refKey.isEmpty()) dels.put(docName(c, base + "/refs/" + refKey));
                dels.put(name);
                JSONArray writes = new JSONArray();
                for (int k = 0; k < dels.length(); k++) writes.put(new JSONObject().put("delete", dels.getString(k)));
                http("POST", docs(c) + ":commit", idToken, new JSONObject().put("writes", writes));
            }
        } catch (Exception ignored) { }
    }

    /** Sends what is queued, oldest first, and stops at the first failure so order and retries stay honest. */
    public static void flushQueue(final Context c) { syncSoon(c); }

    private static final android.os.Handler debounce = new android.os.Handler(android.os.Looper.getMainLooper());
    private static final long DEBOUNCE_MS = 3000;
    private static volatile boolean again = false;

    /**
     * Automatic sync after a capture. Calls that arrive close together (a burst of messages, a share plus the network
     * callback) are collapsed into one pass that starts a few seconds after the last call.
     */
    public static void syncSoon(final Context c) {
        final Context app = c.getApplicationContext();
        if (!CaptureState.configured(app)) return;
        SyncJobService.schedule(app);
        debounce.removeCallbacksAndMessages(null);
        debounce.postDelayed(() -> syncNow(app, null), DEBOUNCE_MS);
    }

    /** Runs one pass on the calling (background) thread; used by the periodic job. True when records are still waiting. */
    static boolean syncBlocking(Context c) {
        final java.util.concurrent.CountDownLatch done = new java.util.concurrent.CountDownLatch(1);
        syncNow(c, done::countDown);
        try { done.await(60, java.util.concurrent.TimeUnit.SECONDS); } catch (InterruptedException ignored) { }
        try {
            String binding = CaptureState.binding(c);
            return !binding.isEmpty() && !"revoked".equals(CaptureState.pairState(c))
                    && PendingStore.hasBinding(c, binding);
        } catch (Throwable t) { return true; }
    }

    /**
     * One pass: check contact independently, send queued records, then run housekeeping.
     * after runs on the main thread when the pass is done, so a screen can redraw once.
     */
    public static void syncNow(final Context c, final Runnable after) {
        final Context app = c.getApplicationContext();
        if (CaptureState.configured(app)) SyncJobService.schedule(app);
        if (!syncLock.compareAndSet(false, true)) {
            // a pass is already running: the screen keeps polling its state, nothing is started twice.
            // A record captured after the running pass read its queue would wait, so ask for one more pass.
            again = true;
            if (after != null) new android.os.Handler(android.os.Looper.getMainLooper()).post(after);
            return;
        }
        app.getSharedPreferences("connect-sync", Context.MODE_PRIVATE).edit().putBoolean("running", true).apply();
        new Thread(() -> {
            int sent = 0;
            String reason = "";
            try {
                lastReason = "";
                if ("revoked".equals(CaptureState.pairState(app))) refreshPairState(app);
                reportCaptureContact(app);
                int refused = 0;
                for (String e : PendingStore.list(app)) {
                    try {
                        JSONObject o = new JSONObject(e);
                        String id = o.optString("id");
                        if (submit(app, o, true) == 200) {
                            PendingReview.record(app,id,"sent",System.currentTimeMillis());
                            sent++;
                            continue;
                        }
                        String failure = lastReason.isEmpty() ? "network" : lastReason;
                        PendingReview.record(app,id,failure,System.currentTimeMillis());
                        // A retained malformed or refused item must not indefinitely block the rest of the queue.
                        if ("scope_unverified".equals(failure)) {
                            if (reason.isEmpty()) reason = failure;
                            continue;
                        }
                        if ("rejected".equals(failure) || "denied".equals(failure) || "conflict_retry".equals(failure)) {
                            if (reason.isEmpty()) reason = failure;
                            if (++refused < 3) continue;
                        } else { reason = failure; }
                        break;
                    } catch (Exception ignored) { reason = "network"; break; }
                }
                refreshPairState(app);
                purgeExpired(app);
            } catch (Throwable t) {
                reason = reason.isEmpty() ? "network" : reason;
            } finally {
                int left = 0;
                try { left = PendingStore.list(app).size(); } catch (Throwable ignored) { }
                long finishedAt = System.currentTimeMillis();
                android.content.SharedPreferences.Editor result = app.getSharedPreferences("connect-sync", Context.MODE_PRIVATE).edit()
                        .putBoolean("running", false).putLong("at", finishedAt)
                        .putInt("sent", sent).putInt("left", left).putString("reason", reason);
                if (sent > 0) result.putLong("lastSuccessAt", finishedAt);
                result.apply();
                // one quiet notice when records have been stuck for too long, at most once a day
                if (left > 0 && !reason.isEmpty()) CaptureNotice.syncStuck(app, left);
                syncLock.set(false);
                if (again && reason.isEmpty()) { again = false; syncSoon(app); }
                if (after != null) new android.os.Handler(android.os.Looper.getMainLooper()).post(after);
            }
        }, "connect-flush").start();
    }

    private static final java.util.concurrent.atomic.AtomicBoolean syncLock = new java.util.concurrent.atomic.AtomicBoolean(false);

    static JSONObject pendingReview(Context c, int offset) {
        return PendingReview.snapshot(c, offset, syncLock.get());
    }

    interface PendingResult { void onResult(String result); }

    /**
     * Retries exactly the selected entry as review-only, with the original idempotency key.
     * No bulk sync, contact write, housekeeping or destructive action is triggered here.
     */
    static String retryPending(Context c, String id, PendingResult after) {
        final Context app = c.getApplicationContext();
        final String binding = CaptureState.binding(app);
        if (!PendingReview.validId(id) || binding.isEmpty() || !CaptureState.configured(app)
                || "revoked".equals(CaptureState.pairState(app))) return "unavailable";
        if (!syncLock.compareAndSet(false,true)) return "busy";
        new Thread(() -> {
            String outcome = "unavailable";
            try {
                JSONObject item = PendingReview.find(PendingStore.list(app),binding,id);
                if (item == null) {
                    outcome = "not_found";
                } else if (binding.equals(CaptureState.binding(app)) && !"revoked".equals(CaptureState.pairState(app))) {
                    lastReason = "";
                    int status = submit(app,item,false);
                    outcome = status == 200 ? "sent" : "failed";
                    long now = System.currentTimeMillis();
                    PendingReview.record(app,id,status == 200 ? "sent" :
                            (lastReason.isEmpty() ? reasonFor(status) : lastReason),now);
                    if (status == 200 && binding.equals(CaptureState.binding(app))) {
                        app.getSharedPreferences("connect-sync", Context.MODE_PRIVATE).edit()
                                .putLong("lastSuccessAt",now).apply();
                    }
                }
            } catch (Exception ignored) {
                outcome = "failed";
            } finally {
                syncLock.set(false);
                final String result = outcome;
                new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> after.onResult(result));
            }
        },"connect-retry-one").start();
        return "started";
    }

    /** Local-only operation, serialized with send and pairing; never calls submit or the server. */
    static String excludePending(Context c, String confirmedBinding, String id, PendingResult after) {
        final Context app = c.getApplicationContext();
        if (!PendingReview.validId(id) || confirmedBinding == null || confirmedBinding.isEmpty()) return "unavailable";
        if (!syncLock.compareAndSet(false,true)) return "busy";
        new Thread(() -> {
            String outcome = "unavailable";
            try {
                synchronized (CaptureState.class) {
                    if (confirmedBinding.equals(CaptureState.binding(app)) && CaptureState.configured(app)
                            && !"revoked".equals(CaptureState.pairState(app))) {
                        PendingStore.ExcludeResult result = PendingStore.exclude(app,confirmedBinding,id);
                        switch (result) {
                            case EXCLUDED:
                                PendingReview.record(app,id,"sent",0); // Forget diagnostic only; no sync-success timestamp.
                                outcome = "excluded";
                                break;
                            case NOT_FOUND: outcome = "not_found"; break;
                            default: outcome = "exclude_failed";
                        }
                    }
                }
            } catch (Exception ignored) {
                outcome = "exclude_failed";
            } finally {
                syncLock.set(false);
                final String result = outcome;
                new android.os.Handler(android.os.Looper.getMainLooper()).post(() -> after.onResult(result));
            }
        },"connect-exclude-one").start();
        return "started";
    }

    /** The outcome of the last sync pass for the screen: when, how many went up, how many are left, and why not. */
    public static JSONObject syncStatus(Context c) {
        android.content.SharedPreferences sp = c.getSharedPreferences("connect-sync", Context.MODE_PRIVATE);
        JSONObject o = new JSONObject();
        try {
            o.put("running", syncLock.get()).put("at", sp.getLong("at", 0)).put("sent", sp.getInt("sent", 0))
                    .put("lastSuccessAt", sp.getLong("lastSuccessAt", 0))
                    .put("left", sp.getInt("left", 0)).put("reason", sp.getString("reason", ""));
            String binding = CaptureState.binding(c);
            if (!binding.isEmpty() && binding.equals(sp.getString("contactBinding", ""))) {
                o.put("contactAt", sp.getLong("contactAt", 0))
                        .put("contactAttemptAt", sp.getLong("contactAttemptAt", 0))
                        .put("contactReason", sp.getString("contactReason", ""));
            }
        } catch (Exception ignored) { }
        return o;
    }

}
