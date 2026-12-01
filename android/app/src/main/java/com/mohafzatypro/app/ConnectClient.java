package com.mohafzatypro.app;

import android.content.Context;

import com.mohafzatypro.app.store.PendingStore;
import com.mohafzatypro.app.store.ReviewStore;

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
    private static String idToken, idUid;
    private static long idTokenExpiresAt;

    private ConnectClient() {}

    /** Why the last send failed, as a short code the screen turns into words. Never any record content. */
    private static volatile String lastReason = "";
    static String reasonFor(int code) {
        if (code == 200 || code == 409) return "";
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
            return o;
        } finally { conn.disconnect(); }
    }

    private static String docs(Context c) { return "https://firestore.googleapis.com/v1/projects/" + FirebaseConfig.projectId(c) + "/databases/(default)/documents"; }
    private static String docName(Context c, String path) { return "projects/" + FirebaseConfig.projectId(c) + "/databases/(default)/documents/" + path; }

    // ---------- Auth ----------

    private static volatile String signInReason = "signin";
    private static synchronized boolean signIn(Context c) throws Exception {
        if (idToken != null && System.currentTimeMillis() < idTokenExpiresAt - 60000) return true;
        String key = FirebaseConfig.apiKey(c), email = CaptureState.deviceEmail(c), pass = CaptureState.devicePassword(c);
        if (key == null || email == null || pass == null) { signInReason = "not_paired"; return false; }
        JSONObject b = new JSONObject().put("email", email).put("password", pass).put("returnSecureToken", true);
        JSONObject r = http("POST", "https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=" + key, null, b);
        if (r.optInt("_status") != 200) { idToken = null; signInReason = "signin"; return false; }
        idToken = r.getString("idToken");
        idUid = r.getString("localId");
        idTokenExpiresAt = System.currentTimeMillis() + Long.parseLong(r.optString("expiresIn", "3600")) * 1000L;
        return true;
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
        JSONObject w = new JSONObject();
        w.put("update", new JSONObject().put("name", docName(c, path)).put("fields", fields(data)));
        w.put("currentDocument", new JSONObject().put("exists", exists));
        if (serverTimeFields.length > 0) {
            JSONArray t = new JSONArray();
            for (String f : serverTimeFields) t.put(new JSONObject().put("fieldPath", f).put("setToServerValue", "REQUEST_TIME"));
            w.put("updateTransforms", t);
        }
        return w;
    }

    private static int commit(Context c, List<JSONObject> writes) throws Exception {
        JSONArray arr = new JSONArray();
        for (JSONObject w : writes) arr.put(w);
        JSONObject r = http("POST", docs(c) + ":commit", idToken, new JSONObject().put("writes", arr));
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

    private static String sha256(String s) throws Exception {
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
     * Same pairing, with a reason for the screen: ok | bad_code | wrong_project | not_configured | code_refused | network.
     * The QR also carries the project id; a QR for another project is refused before anything is sent.
     */
    public static String pairWithReason(Context c, String orgId, String code, String project) {
        try {
            String key = FirebaseConfig.apiKey(c);
            if (key == null) return "not_configured";
            if (project != null && !project.equals(FirebaseConfig.projectId(c))) return "wrong_project";
            if (orgId == null || code == null || !orgId.matches("[A-Za-z0-9_-]{1,64}") || !code.matches("[0-9a-f]{32}")) return "bad_code";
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
            idToken = r.getString("idToken"); idUid = r.getString("localId");
            idTokenExpiresAt = System.currentTimeMillis() + Long.parseLong(r.optString("expiresIn", "3600")) * 1000L;
            String hash = sha256(code);
            List<JSONObject> w = new ArrayList<>();
            // redeem: the pairing doc goes from unused to used by this phone, and the device membership is created
            JSONObject redeem = new JSONObject();
            redeem.put("update", new JSONObject().put("name", docName(c, "orgs/" + orgId + "/pairings/" + hash))
                    .put("fields", new JSONObject().put("usedBy", val(idUid))));
            redeem.put("updateMask", new JSONObject().put("fieldPaths", new JSONArray().put("usedBy")));
            redeem.put("currentDocument", new JSONObject().put("exists", true));
            w.add(redeem);
            String label = (android.os.Build.MANUFACTURER + " " + android.os.Build.MODEL).trim();
            if (label.length() > 40) label = label.substring(0, 40);
            JSONObject m = new JSONObject().put("role", "device").put("pairingId", hash).put("label", label);
            w.add(write(c, "orgs/" + orgId + "/members/" + idUid, m, false, "joinedAt"));
            int st = commit(c, w);
            if (st != 200) return (st == 400 || st == 403 || st == 404 || st == 409) ? "code_refused" : "network";
            CaptureState.setDevice(c, orgId, email, password);
            CaptureState.markPaired(c);
            return "ok";
        } catch (Exception e) {
            return "network";
        }
    }

    /**
     * Asks the server whether this phone is still an active member. A revoked flag, or a missing member or login,
     * means revoked. Offline or a server error leaves the last known state. Blocks: call it off the UI thread.
     */
    public static void refreshPairState(Context c) {
        try {
            String org = CaptureState.orgId(c);
            if (org == null || "revoked".equals(CaptureState.pairState(c))) return;
            if (!signIn(c)) {
                // a sign-in that fails with a bad credential is a deleted account; a network failure is not
                return;
            }
            JSONObject m = read(c, "orgs/" + org + "/members/" + idUid);
            if (m == null) { CaptureState.setPairState(c, "revoked"); return; }
            CaptureState.setPairState(c, m.optBoolean("revoked", false) ? "revoked" : "paired");
        } catch (Exception ignored) { }
    }

    // ---------- Submit ----------

    /** Returns 200 when the record is stored (or was already), or the failing status, or -1 when not paired or offline. */
    public static int submit(Context c, JSONObject entry) {
        try {
            if (!CaptureState.configured(c) || FirebaseConfig.projectId(c) == null) { lastReason = "not_paired"; return -1; }
            if ("revoked".equals(CaptureState.pairState(c))) { lastReason = "revoked"; return -1; }   // the shop removed this phone: keep the queue, send nothing
            if (!signIn(c)) { lastReason = signInReason; return -1; }
            JSONObject first = send(c, entry, true);
            int code = first.optInt("status");
            String itemStatus = first.optString("itemStatus", "");
            if (code == 403) {
                // an auto-save the rules refused (race, cap, settings) goes to review instead
                JSONObject second = send(c, entry, false);
                code = second.optInt("status");
                itemStatus = second.optString("itemStatus", "");
            }
            if (code == 403 && alreadyStored(c, entry.optString("key"))) code = 409;
            if (code == 200 || code == 409) {
                // 409 = this key was already stored (create-only): the record is there, so the queue entry is done
                String key = entry.optString("key");
                PendingStore.remove(c, key);
                CaptureState.bump(c, "submitted");
                // the phone list learns where the record landed, so the review screen tells the truth
                ReviewStore.markSent(c, key, code == 200 ? itemStatus : "");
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
    private static boolean alreadyStored(Context c, String localKey) {
        try {
            String id = docId(localKey);
            if (id == null) return false;
            JSONObject r = http("GET", docs(c) + "/orgs/" + CaptureState.orgId(c) + "/items/" + id, idToken, null);
            return r.optInt("_status") == 200;
        } catch (Exception e) { return false; }
    }

    private static JSONObject send(Context c, JSONObject entry, boolean allowAuto) throws Exception {
        String orgId = CaptureState.orgId(c), key = docId(entry.optString("key"));
        JSONObject summary = entry.optJSONObject("summary"), priv = entry.optJSONObject("private");
        if (summary == null || key == null) return new JSONObject().put("status", 400).put("itemStatus", "");
        for (String f : new String[]{"rawText", "text", "body", "message"}) if (summary.has(f)) return new JSONObject().put("status", 400).put("itemStatus", "");
        long now = System.currentTimeMillis();
        String base = "orgs/" + orgId;
        JSONObject expiresAt = null;
        String ref = summary.optString("refHash", "");
        String refKey = ref.isEmpty() ? null : ref + "_" + summary.optString("kind");
        JSONObject refDoc = refKey == null ? null : read(c, base + "/refs/" + refKey);

        boolean hasPrivate = false;
        if (priv != null) {
            Iterator<String> it = priv.keys();
            while (it.hasNext()) { Object v = priv.opt(it.next()); if (v != null && v != JSONObject.NULL && !"".equals(v)) hasPrivate = true; }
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
        } else if (allowAuto) {
            JSONObject settings = read(c, base + "/settings/autosave");
            usage = read(c, base + "/usage/" + day);
            if (usage != null) { dayCount = usage.optLong("count"); dayAmount = usage.optLong("amountMinor"); }
            String hash = summary.optString("counterpartyHash", "");
            boolean known = !hash.isEmpty() && read(c, base + "/knownNumbers/" + hash) != null;
            gate = gate(settings, summary, known, dayCount, dayAmount, amount);
            if ("allowed".equals(gate)) {
                status = "Reviewed"; auto = true; useUsage = true;
                decisionsOne = new JSONObject().put("by", "auto-save").put("from", "Pending Review").put("to", "Reviewed")
                        .put("at", now).put("note", "auto-save").put("reasonCode", JSONObject.NULL);
            }
        }

        Date exp = new Date(now + RETENTION_MS);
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
        if (hasPrivate) {
            JSONObject b = new JSONObject();
            for (String f : new String[]{"counterpartyName", "counterpartyPhone", "walletPhone", "reference"}) {
                Object v = priv.opt(f); b.put(f, v == null ? JSONObject.NULL : v);
            }
            w.add(write(c, base + "/items/" + key + "/private/block", b, false));
        }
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
    public static void purgeExpired(Context c) {
        try {
            if (!CaptureState.configured(c) || !signIn(c)) return;
            String orgId = CaptureState.orgId(c), base = "orgs/" + orgId;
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
        try { return !PendingStore.list(c).isEmpty(); } catch (Throwable t) { return true; }
    }

    /**
     * One pass of everything that talks to the server: the send queue first (so a record exists before a
     * decision about it is sent), then the decisions made on the phone, then the housekeeping.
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
                for (String e : PendingStore.list(app)) {
                    try {
                        JSONObject o = new JSONObject(e);
                        if (submit(app, o) != 200) { reason = lastReason.isEmpty() ? "network" : lastReason; break; }
                        sent++;
                    } catch (Exception ignored) { reason = "network"; break; }
                }
                syncDecisions(app);
                ReviewStore.purge(app, System.currentTimeMillis() - 30L * 24 * 60 * 60 * 1000);
                purgeExpired(app);
                refreshPairState(app);
            } catch (Throwable t) {
                reason = reason.isEmpty() ? "network" : reason;
            } finally {
                int left = 0;
                try { left = PendingStore.list(app).size(); } catch (Throwable ignored) { }
                app.getSharedPreferences("connect-sync", Context.MODE_PRIVATE).edit()
                        .putBoolean("running", false).putLong("at", System.currentTimeMillis())
                        .putInt("sent", sent).putInt("left", left).putString("reason", reason).apply();
                syncLock.set(false);
                if (again && reason.isEmpty()) { again = false; syncSoon(app); }
                if (after != null) new android.os.Handler(android.os.Looper.getMainLooper()).post(after);
            }
        }, "connect-flush").start();
    }

    private static final java.util.concurrent.atomic.AtomicBoolean syncLock = new java.util.concurrent.atomic.AtomicBoolean(false);

    /** The outcome of the last sync pass for the screen: when, how many went up, how many are left, and why not. */
    public static JSONObject syncStatus(Context c) {
        android.content.SharedPreferences sp = c.getSharedPreferences("connect-sync", Context.MODE_PRIVATE);
        JSONObject o = new JSONObject();
        try {
            o.put("running", syncLock.get()).put("at", sp.getLong("at", 0)).put("sent", sp.getInt("sent", 0))
                    .put("left", sp.getInt("left", 0)).put("reason", sp.getString("reason", ""));
        } catch (Exception ignored) { }
        return o;
    }

    // ---------- Decisions made on the phone ----------

    /**
     * Sends the confirms the person made on the phone. A confirm is local first: it is written to ReviewStore
     * the moment they tap, so it holds with no connection, and this pass sends it when there is one.
     *
     * The record is read first because the write has to carry the current version (a stale one is refused by
     * the rules), then the phone writes the same decision trail a reviewer writes on the web: status Reviewed,
     * version + 1, one decision authored by this device's uid, and its audit entry, in one commit.
     *
     * 200 sent · 409 already decided elsewhere · 404 not submitted yet · 403 the rules do not allow it yet.
     */
    public static void syncDecisions(Context c) {
        if (!CaptureState.configured(c)) return;
        for (JSONObject rec : ReviewStore.list(c)) {
            if (!"pending".equals(rec.optString("confirm"))) continue;
            // a record that has not reached the server has nothing to confirm yet (the rules answer 403 for a missing record)
            if (!"sent".equals(rec.optString("send"))) continue;
            String key = rec.optString("key");
            int code = confirmOnServer(c, key);
            if (code == 200) {
                ReviewStore.markConfirmed(c, key);
                CaptureNotice.cancel(c, key);
            } else if (code == 409) {
                ReviewStore.markConfirmDone(c, key);
            } else if (code == 404) {
                break;                       // the submit has not landed yet: try again on the next pass
            } else if (code == 403) {
                ReviewStore.markBlocked(c, key, 403);
                break;                       // every other record would be refused the same way
            } else {
                break;                       // offline or a server error: keep the decision and retry later
            }
        }
    }

    private static int confirmOnServer(Context c, String key) {
        try {
            if (!CaptureState.configured(c) || "revoked".equals(CaptureState.pairState(c))) return -1;
            key = docId(key);
            if (key == null) return -1;
            if (!signIn(c)) return -1;
            String org = CaptureState.orgId(c), base = "orgs/" + org;
            JSONObject r = http("GET", docs(c) + "/" + base + "/items/" + key, idToken, null);
            int st = r.optInt("_status");
            if (st == 403) return 403;
            if (st == 404) return 404;
            if (st != 200) return -1;
            JSONObject f = r.optJSONObject("fields");
            if (f == null) return 404;
            String status = f.has("status") ? f.getJSONObject("status").optString("stringValue", "") : "";
            if (!"Pending Review".equals(status)) return 409;   // already reviewed, rejected, matched or a conflict
            long version = f.has("version") ? f.getJSONObject("version").optLong("integerValue", 0) : 0;
            if (version < 1) return 409;
            JSONArray decisions = new JSONArray();
            JSONObject d = f.optJSONObject("decisions");
            if (d != null && d.has("arrayValue")) {
                JSONArray vals = d.getJSONObject("arrayValue").optJSONArray("values");
                if (vals != null) for (int i = 0; i < vals.length(); i++) decisions.put(plain(vals.getJSONObject(i)));
            }
            decisions.put(new JSONObject().put("by", idUid).put("from", "Pending Review").put("to", "Reviewed")
                    .put("at", System.currentTimeMillis()).put("note", "phone-confirm").put("reasonCode", JSONObject.NULL));
            JSONObject upd = new JSONObject();
            upd.put("update", new JSONObject().put("name", docName(c, base + "/items/" + key))
                    .put("fields", fields(new JSONObject().put("status", "Reviewed")
                            .put("version", version + 1).put("decisions", decisions))));
            upd.put("updateMask", new JSONObject().put("fieldPaths",
                    new JSONArray().put("status").put("version").put("decisions")));
            upd.put("currentDocument", new JSONObject().put("exists", true));
            JSONObject audit = write(c, base + "/audit/" + key + "_" + (version + 1),
                    new JSONObject().put("uid", idUid).put("orgId", org).put("action", "decide")
                            .put("id", key).put("status", "Reviewed").put("to", "Reviewed"), false, "at");
            int code = commit(c, java.util.Arrays.asList(upd, audit));
            return code == 200 ? 200 : code;
        } catch (Exception e) {
            return -1;
        }
    }
}
