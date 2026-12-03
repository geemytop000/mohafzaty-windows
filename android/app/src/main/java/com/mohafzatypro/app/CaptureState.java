package com.mohafzatypro.app;

import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.provider.Settings;

import com.mohafzatypro.app.store.PendingStore;
import com.mohafzatypro.app.store.SecretBox;

import org.json.JSONObject;

/**
 * Local capture state: timestamps, counters and the optional server binding.
 * It holds no message text and no customer data, and nothing here is ever logged.
 */
public final class CaptureState {
    private static final String PREFS = "connect-capture";
    private static final String BINDING = "capture_binding";
    private static final String ORG = "org_id";
    private static final String DEVICE_EMAIL = "device_email";
    private static final String REFRESH = "wallet_capture_refresh_sealed";
    private static final String DEVICE_PASS = "device_password_sealed";
    private static final String[] COUNTERS = {"captured", "blocked", "unknown", "duplicates", "queued", "submitted", "failed", "stub", "stub_blocked"};

    private CaptureState() {}

    private static SharedPreferences p(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    static long get(Context c, String k) { return p(c).getLong(k, 0L); }
    static void set(Context c, String k, long v) { p(c).edit().putLong(k, v).apply(); }
    static void bump(Context c, String k) { set(c, k, get(c, k) + 1); }

    /** Why the last message was not turned into a record: a status and reason code only, never any text. */
    static void recordReject(Context c, String code) {
        if (code == null) code = "unknown";
        if (code.length() > 120) code = code.substring(0, 120);
        p(c).edit().putString("last_reject", code).putLong("last_reject_at", System.currentTimeMillis()).apply();
    }
    static void recordSelfTest(Context c, boolean ok, String detail) {
        if (detail == null) detail = "";
        if (detail.length() > 120) detail = detail.substring(0, 120);
        p(c).edit().putString("selftest", (ok ? "ok" : "fail") + ":" + detail).putLong("selftest_at", System.currentTimeMillis()).apply();
    }
    /** The system WebView the parser runs in (an old one explains a script that works elsewhere and fails here). */
    static String webViewVersion(Context c) {
        try {
            if (android.os.Build.VERSION.SDK_INT >= 26) {
                android.content.pm.PackageInfo pi = android.webkit.WebView.getCurrentWebViewPackage();
                if (pi != null) return pi.packageName + " " + pi.versionName;
            }
        } catch (Throwable ignored) { }
        return "";
    }

    public static void markCaptured(Context c) { set(c, "lastCaptureAt", System.currentTimeMillis()); }
    private static volatile Boolean listenerConnected;
    public static void markConnected(Context c) { listenerConnected = true; set(c, "connectedAt", System.currentTimeMillis()); set(c, "connected", 1); }
    public static void markDisconnected(Context c) { listenerConnected = false; set(c, "disconnectedAt", System.currentTimeMillis()); set(c, "connected", 0); }

    public static String orgId(Context c) {
        String v = p(c).getString(ORG, null);
        return v == null || v.isEmpty() ? null : v;
    }
    public static String deviceEmail(Context c) {
        String v = p(c).getString(DEVICE_EMAIL, null);
        return v == null || v.isEmpty() ? null : v;
    }
    public static String devicePassword(Context c) {
        String sealed = p(c).getString(DEVICE_PASS, null);
        if (sealed == null) return null;
        try { return SecretBox.open(c, sealed); } catch (Exception e) { return null; }
    }
    /** none | paired | revoked, as last confirmed with the server (the phone cannot know a revoke while offline). */
    public static String pairState(Context c) { return p(c).getString("pair_state", configured(c) ? "paired" : "none"); }
    public static void setPairState(Context c, String s) { p(c).edit().putString("pair_state", s).putLong("pair_checked_at", System.currentTimeMillis()).apply(); }
    static synchronized void setPairState(Context c, String expectedBinding, String state) {
        if (expectedBinding.equals(binding(c))) setPairState(c, state);
    }
    public static long pairedAt(Context c) { return p(c).getLong("paired_at", 0); }
    public static void markPaired(Context c) { p(c).edit().putString("pair_state", "paired").putLong("paired_at", System.currentTimeMillis()).apply(); }
    public static boolean configured(Context c) {
        return orgId(c) != null && (p(c).contains(REFRESH) || (deviceEmail(c) != null && devicePassword(c) != null));
    }

    static String captureRefresh(Context c) throws Exception {
        String sealed = p(c).getString(REFRESH, null);
        return sealed == null ? null : SecretBox.open(c, sealed);
    }

    static synchronized boolean saveCaptureSession(Context c, String org, String refresh, String previousBinding) throws Exception {
        if (!previousBinding.equals(binding(c)) || (orgId(c) != null && !orgId(c).equals(org))) return false;
        return p(c).edit().putString(ORG, org).putString(REFRESH, SecretBox.seal(c, refresh))
                .putString(BINDING, java.util.UUID.randomUUID().toString()).remove(DEVICE_EMAIL)
                .remove(DEVICE_PASS).putString("pair_state", "paired")
                .putLong("paired_at", System.currentTimeMillis()).commit();
    }

    static synchronized boolean rotateCaptureRefresh(Context c, String binding, String refresh) throws Exception {
        return binding.equals(binding(c)) && p(c).edit().putString(REFRESH, SecretBox.seal(c, refresh)).commit();
    }

    /** Local binding identifier. The encrypted queue never contains credentials. */
    public static synchronized String binding(Context c) {
        SharedPreferences prefs = p(c);
        if (orgId(c) == null || (!prefs.contains(REFRESH) && (deviceEmail(c) == null || !prefs.contains(DEVICE_PASS)))) return "";
        String value = prefs.getString(BINDING, "");
        if (value.isEmpty()) {
            value = java.util.UUID.randomUUID().toString();
            prefs.edit().putString(BINDING, value).apply();
        }
        return value;
    }

    /**
     * The phone's own Firebase login, made when it paired. The password is random, sealed with the Keystore
     * key, never shown and never leaves the phone except to Google's sign-in.
     */
    public static synchronized void setDevice(Context c, String orgId, String email, String password) throws Exception {
        String existing = orgId(c);
        if (orgId != null && existing != null && !existing.equals(orgId)) {
            throw new IllegalStateException("wrong_shop");
        }
        SharedPreferences.Editor ed = p(c).edit().remove(REFRESH);
        if (orgId == null || orgId.isEmpty()) ed.remove(ORG); else ed.putString(ORG, orgId);
        if (email == null || email.isEmpty()) ed.remove(DEVICE_EMAIL); else ed.putString(DEVICE_EMAIL, email);
        if (password == null || password.isEmpty()) ed.remove(DEVICE_PASS); else ed.putString(DEVICE_PASS, SecretBox.seal(c, password));
        if (orgId == null || email == null || password == null) ed.remove(BINDING);
        else ed.putString(BINDING, java.util.UUID.randomUUID().toString());
        ed.apply();
    }

    /** Whether this app may receive wallet SMS. Read from the system, never assumed. */
    public static boolean smsGranted(Context c) {
        return c.checkSelfPermission(android.Manifest.permission.RECEIVE_SMS)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** The path a new message would take right now: SMS when granted, notifications as the fallback, else none. */
    public static String activePath(Context c) {
        if (smsGranted(c)) return "sms";
        if (listenerEnabled(c)) return "notifications";
        return "none";
    }

    /** Whether this app currently holds notification access. Read from the system setting, never assumed. */
    public static boolean listenerEnabled(Context c) {
        String flat = Settings.Secure.getString(c.getContentResolver(), "enabled_notification_listeners");
        if (flat == null || flat.isEmpty()) return false;
        for (String part : flat.split(":")) {
            ComponentName cn = ComponentName.unflattenFromString(part);
            if (cn != null && c.getPackageName().equals(cn.getPackageName())) return true;
        }
        return false;
    }

    public static String statusJson(Context c) {
        try {
            JSONObject o = new JSONObject();
            o.put("connected", listenerConnected == null ? JSONObject.NULL : listenerConnected);
            o.put("lastCaptureAt", get(c, "lastCaptureAt"));
            o.put("lastConnectedAt", get(c, "connectedAt"));
            o.put("disconnectedAt", get(c, "disconnectedAt"));
            JSONObject counts = new JSONObject();
            for (String k : COUNTERS) counts.put(k, get(c, k));
            o.put("counts", counts);
            o.put("lastReject", p(c).getString("last_reject", ""));
            o.put("lastRejectAt", get(c, "last_reject_at"));
            o.put("selfTest", p(c).getString("selftest", ""));
            o.put("selfTestAt", get(c, "selftest_at"));
            o.put("webView", webViewVersion(c));
            o.put("sdk", android.os.Build.VERSION.SDK_INT);
            o.put("smsGranted", smsGranted(c));
            o.put("path", activePath(c));
            o.put("pending", PendingStore.count(c));
            o.put("configured", configured(c));
            o.put("paired", configured(c));
            o.put("pairState", pairState(c));
            o.put("pairedAt", pairedAt(c));
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }
}
