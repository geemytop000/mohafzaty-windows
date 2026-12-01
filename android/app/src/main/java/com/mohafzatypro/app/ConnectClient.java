package com.mohafzatypro.app;

import android.content.Context;
import android.provider.Settings;

import com.mohafzatypro.app.store.PendingStore;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Sends parsed fields to the configured endpoint. It never sends message text: the queue it reads holds
 * fields only, and PendingStore refuses a body. Without a configured endpoint and token, nothing leaves
 * the phone at all.
 */
public final class ConnectClient {
    private ConnectClient() {}

    /** Returns the HTTP status, or -1 when there is no binding or the request failed. */
    public static int submit(Context c, JSONObject entry) {
        String endpoint = CaptureState.endpoint(c);
        String path = "/api/items";
        if (endpoint == null) {
            // No manual binding: use the Firebase backend from the bundled config, when it is real.
            endpoint = FirebaseConfig.functionsBase(c);
            path = "/submitItem";
        }
        String token = CaptureState.token(c);
        if (endpoint == null || token == null) return -1;
        HttpURLConnection conn = null;
        try {
            JSONObject body = new JSONObject();
            body.put("idempotencyKey", entry.optString("key"));
            String deviceId = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ANDROID_ID);
            body.put("deviceId", deviceId == null ? "device" : deviceId);
            body.put("summary", entry.optJSONObject("summary"));
            body.put("private", entry.optJSONObject("private"));
            URL url = new URL(endpoint.replaceAll("/+$", "") + path);
            conn = (HttpURLConnection) url.openConnection();
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(12000);
            conn.setRequestMethod("POST");
            conn.setDoOutput(true);
            conn.setRequestProperty("content-type", "application/json; charset=utf-8");
            conn.setRequestProperty("authorization", "Bearer " + token);
            try (OutputStream os = conn.getOutputStream()) {
                os.write(body.toString().getBytes("UTF-8"));
            }
            int code = conn.getResponseCode();
            if (code == 200) {
                PendingStore.remove(c, entry.optString("key"));
                CaptureState.bump(c, "submitted");
                return code;
            }
            CaptureState.bump(c, "failed");
            return code;
        } catch (Exception e) {
            CaptureState.bump(c, "failed");
            return -1;
        } finally {
            if (conn != null) conn.disconnect();
        }
    }

    /** Sends what is queued, oldest first, and stops at the first failure so order and retries stay honest. */
    public static void flushQueue(final Context c) {
        final Context app = c.getApplicationContext();
        new Thread(() -> {
            for (String e : PendingStore.list(app)) {
                try {
                    JSONObject o = new JSONObject(e);
                    if (submit(app, o) != 200) break;
                } catch (Exception ignored) { break; }
            }
        }, "connect-flush").start();
    }
}
