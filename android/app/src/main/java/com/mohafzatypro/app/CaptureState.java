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
    private static final String TOKEN = "device_token_sealed";
    private static final String ENDPOINT = "endpoint";
    private static final String[] COUNTERS = {"captured", "blocked", "unknown", "duplicates", "queued", "submitted", "failed"};

    private CaptureState() {}

    private static SharedPreferences p(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }
    static long get(Context c, String k) { return p(c).getLong(k, 0L); }
    static void set(Context c, String k, long v) { p(c).edit().putLong(k, v).apply(); }
    static void bump(Context c, String k) { set(c, k, get(c, k) + 1); }

    public static void markCaptured(Context c) { set(c, "lastCaptureAt", System.currentTimeMillis()); }
    public static void markConnected(Context c) { set(c, "connectedAt", System.currentTimeMillis()); set(c, "connected", 1); }
    public static void markDisconnected(Context c) { set(c, "disconnectedAt", System.currentTimeMillis()); set(c, "connected", 0); }

    public static String endpoint(Context c) {
        String e = p(c).getString(ENDPOINT, null);
        return e == null || e.isEmpty() ? null : e;
    }
    public static String token(Context c) {
        String sealed = p(c).getString(TOKEN, null);
        if (sealed == null) return null;
        try { return SecretBox.open(c, sealed); } catch (Exception e) { return null; }
    }
    public static boolean configured(Context c) { return endpoint(c) != null && token(c) != null; }

    /** The device token is sealed with the Keystore key: it is never stored in clear and never shown back. */
    public static void setConfig(Context c, String endpoint, String token) throws Exception {
        SharedPreferences.Editor ed = p(c).edit();
        if (endpoint == null || endpoint.isEmpty()) ed.remove(ENDPOINT); else ed.putString(ENDPOINT, endpoint);
        if (token == null || token.isEmpty()) ed.remove(TOKEN); else ed.putString(TOKEN, SecretBox.seal(c, token));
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
            o.put("connected", get(c, "connected") == 1);
            o.put("lastCaptureAt", get(c, "lastCaptureAt"));
            o.put("lastConnectedAt", get(c, "connectedAt"));
            o.put("disconnectedAt", get(c, "disconnectedAt"));
            JSONObject counts = new JSONObject();
            for (String k : COUNTERS) counts.put(k, get(c, k));
            o.put("counts", counts);
            o.put("smsGranted", smsGranted(c));
            o.put("path", activePath(c));
            o.put("pending", PendingStore.count(c));
            o.put("configured", configured(c));
            String e = endpoint(c);
            o.put("endpoint", e == null ? "" : e);
            return o.toString();
        } catch (Exception e) {
            return "{}";
        }
    }
}
