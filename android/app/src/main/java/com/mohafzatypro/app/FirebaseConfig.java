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
    private static JSONObject cfg, walletCfg;

    private FirebaseConfig() {}

    private static synchronized JSONObject load(Context c, boolean walletQr) {
        JSONObject cached = walletQr ? walletCfg : cfg;
        if (cached != null) return cached;
        JSONObject result = new JSONObject();
        String file = walletQr ? "connect/wallet-qr-firebase.json" : "connect/firebase-config.json";
        try (InputStream in = c.getAssets().open(file)) {
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            for (int n; (n = in.read(chunk)) != -1;) buf.write(chunk, 0, n);
            result = new JSONObject(buf.toString("UTF-8"));
        } catch (Exception ignored) { }
        if (walletQr) walletCfg = result; else cfg = result;
        return result;
    }

    /** The Firebase project id and web API key, or null while the config still holds placeholders. */
    static String projectId(Context c) { return projectId(c, CaptureState.walletQr(c)); }
    static String apiKey(Context c) { return apiKey(c, CaptureState.walletQr(c)); }

    static String projectId(Context c, boolean walletQr) { return real(c, walletQr, "projectId"); }
    static String apiKey(Context c, boolean walletQr) { return real(c, walletQr, "apiKey"); }

    private static String real(Context c, boolean walletQr, String key) {
        JSONObject o = load(c, walletQr);
        for (String k : new String[]{"projectId", "apiKey", "appId"}) {
            String v = o.optString(k);
            if (v.isEmpty() || v.contains("YOUR_")) return null;
        }
        return o.optString(key);
    }
}
