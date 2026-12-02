package com.mohafzatypro.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/** Debug-only transport. Synthetic device credentials stay in memory and never enable capture. */
final class LocalPairingPilot {
    private static final String ORIGIN = "http://127.0.0.1:8788";
    private String token;
    private String requestId;
    private long expiresAt;

    synchronized String request(String qr, String deviceToken) {
        token = null;
        requestId = null;
        if (qr == null || qr.length() > 1024 || deviceToken == null || deviceToken.length() > 3000 ||
                !deviceToken.matches("[A-Za-z0-9_.-]+")) return "{}";
        try {
            JSONObject result = send("/api/pair/request", deviceToken, new JSONObject().put("qr", qr), 201);
            String id = result.optString("requestId");
            expiresAt = result.optLong("expiresAt");
            if (!id.matches("[0-9a-f]{32}") || expiresAt <= System.currentTimeMillis()) return "{}";
            token = deviceToken;
            requestId = id;
            return new JSONObject().put("requestId", id).toString();
        } catch (Exception ignored) {
            return "{}";
        }
    }

    synchronized String status() {
        if (requestId == null || token == null || expiresAt <= System.currentTimeMillis()) {
            token = null;
            requestId = null;
            return "{}";
        }
        try {
            JSONObject result = send("/api/pair/request-status", token,
                    new JSONObject().put("requestId", requestId), 200);
            boolean paired = result.optBoolean("paired");
            if (paired) {
                token = null;
                requestId = null;
            }
            return new JSONObject().put("paired", paired).toString();
        } catch (Exception ignored) {
            return "{}";
        }
    }

    private JSONObject send(String path, String bearer, JSONObject body, int expected) throws Exception {
        HttpURLConnection connection = (HttpURLConnection) new URL(ORIGIN + path).openConnection();
        try {
            connection.setInstanceFollowRedirects(false);
            connection.setConnectTimeout(6000);
            connection.setReadTimeout(6000);
            connection.setRequestMethod("POST");
            connection.setRequestProperty("Authorization", "Bearer " + bearer);
            connection.setRequestProperty("Content-Type", "application/json");
            connection.setDoOutput(true);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body.toString().getBytes(StandardCharsets.UTF_8));
            }
            if (connection.getResponseCode() != expected) throw new IllegalStateException("pilot_request_refused");
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[1024];
                for (int read; (read = in.read(buffer)) != -1;) {
                    if (out.size() + read > 4096) throw new IllegalStateException("pilot_response_too_large");
                    out.write(buffer, 0, read);
                }
                return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8));
            }
        } finally {
            connection.disconnect();
        }
    }
}
