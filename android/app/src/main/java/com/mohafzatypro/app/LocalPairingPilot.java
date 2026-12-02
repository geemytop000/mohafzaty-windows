package com.mohafzatypro.app;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.net.Proxy;
import java.net.SocketTimeoutException;
import java.io.IOException;
import android.os.SystemClock;
import android.security.NetworkSecurityPolicy;
import java.nio.charset.StandardCharsets;

/** Debug-only transport. Synthetic device credentials stay in memory and never enable capture. */
final class LocalPairingPilot {
    private static final String ORIGIN = BuildConfig.PAIRING_PILOT_ORIGIN;
    private String token;
    private String requestId;
    private long deadline;

    synchronized String request(String qr, String deviceToken) {
        token = null;
        requestId = null;
        if (qr == null || qr.length() > 1024 || deviceToken == null || deviceToken.length() > 3000 ||
                !deviceToken.matches("[A-Za-z0-9_.-]+")) return error("input_invalid");
        try {
            JSONObject result = send("/api/pair/request", deviceToken, new JSONObject().put("qr", qr), 201);
            String id = result.optString("requestId");
            long ttl = result.optLong("expiresAt") - result.optLong("serverDate");
            if (!id.matches("[0-9a-f]{32}") || result.optLong("serverDate") <= 0 || ttl <= 0 || ttl > 121000) {
                return error("invalid_reply");
            }
            deadline = SystemClock.elapsedRealtime() + ttl;
            token = deviceToken;
            requestId = id;
            return new JSONObject().put("requestId", id).toString();
        } catch (Exception failure) {
            return failure(failure);
        }
    }

    synchronized String status() {
        if (requestId == null || token == null || deadline <= SystemClock.elapsedRealtime()) {
            token = null;
            requestId = null;
            return error("expired");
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
        } catch (Exception failure) {
            return failure(failure);
        }
    }

    private static String error(String code) {
        return "{\"error\":\"" + code + "\"}";
    }

    private static String failure(Exception e) {
        if (e instanceof PilotFailure) return error(e.getMessage());
        if (e instanceof SocketTimeoutException) return error("timeout");
        if (e instanceof IOException) return error("connection_failed");
        return error("invalid_reply");
    }

    private static final class PilotFailure extends Exception {
        PilotFailure(String code) { super(code); }
    }

    private JSONObject send(String path, String bearer, JSONObject body, int expected) throws Exception {
        if (ORIGIN.startsWith("http://") && android.os.Build.VERSION.SDK_INT >= 24 &&
                !NetworkSecurityPolicy.getInstance().isCleartextTrafficPermitted("127.0.0.1")) {
            throw new PilotFailure("cleartext_blocked");
        }
        HttpURLConnection connection = (HttpURLConnection) new URL(ORIGIN + path).openConnection(Proxy.NO_PROXY);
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
            int status = connection.getResponseCode();
            if (status != expected) throw new PilotFailure("http_" + status);
            long serverDate = connection.getDate();
            try (InputStream in = connection.getInputStream(); ByteArrayOutputStream out = new ByteArrayOutputStream()) {
                byte[] buffer = new byte[1024];
                for (int read; (read = in.read(buffer)) != -1;) {
                    if (out.size() + read > 4096) throw new IllegalStateException("pilot_response_too_large");
                    out.write(buffer, 0, read);
                }
                return new JSONObject(new String(out.toByteArray(), StandardCharsets.UTF_8)).put("serverDate", serverDate);
            }
        } finally {
            connection.disconnect();
        }
    }
}
