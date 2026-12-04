package com.mohafzatypro.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.mohafzatypro.app.store.SecretBox;
import org.json.JSONObject;
import java.security.SecureRandom;
import java.util.Locale;

/** One Android-initiated link. Only its challenge leaves via the browser launch URL. */
final class WalletDirectPairing {
    private static final String KEY = "sealed-request";
    private static final long TTL = 180000L;
    private WalletDirectPairing() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("wallet-qr-direct", Context.MODE_PRIVATE);
    }

    static synchronized String begin(Context c) throws Exception {
        byte[] bytes = new byte[32];
        new SecureRandom().nextBytes(bytes);
        StringBuilder verifier = new StringBuilder(64);
        for (byte b : bytes) verifier.append(String.format(Locale.ROOT, "%02x", b & 255));
        String value = verifier.toString();
        JSONObject saved = new JSONObject().put("v", value).put("issued", System.currentTimeMillis());
        if (!prefs(c).edit().putString(KEY, SecretBox.seal(c, saved.toString())).commit()) {
            throw new IllegalStateException("request_not_saved");
        }
        return ConnectClient.sha256(value);
    }

    static synchronized String take(Context c, String challenge) throws Exception {
        if (challenge == null || !challenge.matches("[0-9a-f]{64}")) return null;
        String sealed = prefs(c).getString(KEY, null);
        if (sealed == null) return null;
        JSONObject stored = new JSONObject(SecretBox.open(c,sealed));
        long age = System.currentTimeMillis() - stored.getLong("issued");
        String verifier = stored.getString("v");
        if (age < 0 || age >= TTL) { clear(c); return null; }
        if (!verifier.matches("[0-9a-f]{64}") || !ConnectClient.sha256(verifier).equals(challenge)) return null;
        return prefs(c).edit().remove(KEY).commit() ? verifier : null;
    }

    static synchronized void clear(Context c) { prefs(c).edit().remove(KEY).commit(); }
}
