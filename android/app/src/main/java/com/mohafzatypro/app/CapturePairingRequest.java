package com.mohafzatypro.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.mohafzatypro.app.store.SecretBox;
import org.json.JSONObject;

/** Retain one short-lived approval only on this device, including across Activity recreation. */
final class CapturePairingRequest {
    private static final String FILE = "connect-pairing-request";
    private static final String KEY = "sealed-pending";
    static final long LIFETIME_MS = 180000L;
    final String verifier;
    final String binding;
    final long expiresAt;

    CapturePairingRequest(String verifier, String binding, long expiresAt) {
        this.verifier = verifier;
        this.binding = binding;
        this.expiresAt = expiresAt;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(FILE, Context.MODE_PRIVATE);
    }

    boolean expired(long now) { return now >= expiresAt || expiresAt - now > LIFETIME_MS; }

    static synchronized boolean save(Context c, CapturePairingRequest r) throws Exception {
        JSONObject data = new JSONObject().put("v", r.verifier).put("b", r.binding).put("e", r.expiresAt);
        return prefs(c).edit().putString(KEY, SecretBox.seal(c, data.toString())).commit();
    }

    static synchronized CapturePairingRequest read(Context c) {
        String sealed = prefs(c).getString(KEY, null);
        if (sealed == null) return null;
        try {
            JSONObject data = new JSONObject(SecretBox.open(c, sealed));
            String v = data.getString("v");
            if (!v.matches("[a-f0-9]{64}")) throw new IllegalArgumentException();
            return new CapturePairingRequest(v, data.getString("b"), data.getLong("e"));
        } catch (Exception e) {
            prefs(c).edit().remove(KEY).commit();
            return null;
        }
    }

    static synchronized boolean isCurrent(Context c, CapturePairingRequest request) {
        CapturePairingRequest current = read(c);
        return current != null && current.verifier.equals(request.verifier);
    }

    static synchronized void clear(Context c, CapturePairingRequest request) {
        if (request == null || isCurrent(c, request)) prefs(c).edit().remove(KEY).commit();
    }

    static synchronized boolean complete(Context c, CapturePairingRequest request, String org, String refresh) throws Exception {
        if (!isCurrent(c, request) || request.expired(System.currentTimeMillis())) return false;
        boolean saved = CaptureState.saveCaptureSession(c, org, refresh, request.binding);
        if (saved) clear(c, request);
        return saved;
    }
}
