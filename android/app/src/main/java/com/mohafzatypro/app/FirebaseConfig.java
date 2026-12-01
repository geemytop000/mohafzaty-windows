package com.mohafzatypro.app;

import android.content.Context;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;

/**
 * Reads the bundled Firebase client config (assets/connect/firebase-config.json, mirrored from the single
 * source in the repo). Placeholders mean "not configured yet": the phone then stays queue-only, exactly
 * like a missing manual endpoint, and nothing calls a placeholder URL.
 */
final class FirebaseConfig {
    private static JSONObject cfg;

    private FirebaseConfig() {}

    private static synchronized JSONObject load(Context c) {
        if (cfg != null) return cfg;
        cfg = new JSONObject();
        try {
            InputStream in = c.getAssets().open("connect/firebase-config.json");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            for (int n; (n = in.read(chunk)) != -1;) buf.write(chunk, 0, n);
            in.close();
            cfg = new JSONObject(buf.toString("UTF-8"));
        } catch (Exception ignored) { }
        return cfg;
    }

    /** The Firebase project id and web API key, or null while the config still holds placeholders. */
    static String projectId(Context c) { return real(c, "projectId"); }
    static String apiKey(Context c) { return real(c, "apiKey"); }

    private static String real(Context c, String key) {
        JSONObject o = load(c);
        for (String k : new String[]{"projectId", "apiKey", "appId"}) {
            String v = o.optString(k);
            if (v.isEmpty() || v.contains("YOUR_")) return null;
        }
        return o.optString(key);
    }
}
