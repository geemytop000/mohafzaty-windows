package com.mohafzatypro.app.store;

import android.content.Context;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;

/**
 * The phone's own list of captured records, so the person can review and confirm on the phone without the
 * web app. Fields only: amount, provider, kind, direction, time and the sender's name; a message body is
 * refused here exactly as in PendingStore.
 *
 * Each entry keeps the send state, the server status as last known, and the phone's own decision. That last
 * part is what makes the confirm work offline: the decision is written here first and synced later.
 *
 * Sealed with the same Keystore key as the send queue and dropped after the same 30 days as the server.
 */
public final class ReviewStore {
    private static final String FILE = "connect-records.jsonl";
    private static final int MAX = 200;
    private static final int MAX_NAME = 60;
    private static final String[] FORBIDDEN = {"rawText", "text", "body", "message"};

    private ReviewStore() {}

    /** Adds a captured record. Fields only: the sender's name is the only personal value kept, and only for the list. */
    public static synchronized void add(Context context, String key, String summaryJson, String privateJson) {
        try {
            if (key == null || key.isEmpty()) return;
            if (find(read(context), key) != null) return;
            JSONObject summary = new JSONObject(summaryJson == null ? "{}" : summaryJson);
            for (String f : FORBIDDEN) if (summary.has(f)) return;
            JSONObject entry = new JSONObject();
            entry.put("key", key);
            entry.put("at", System.currentTimeMillis());
            entry.put("summary", summary);
            entry.put("name", cleanName(privateJson));
            entry.put("send", "queued");      // queued | sent | failed
            entry.put("server", "");          // as last told by the server
            entry.put("confirm", "");         // "" | pending | synced | decided
            entry.put("confirmAt", 0L);
            entry.put("block", 0);            // last status that stopped a sync (403 = rules not deployed yet)
            List<JSONObject> all = read(context);
            long cutoff = System.currentTimeMillis() - 30L * 24 * 60 * 60 * 1000;
            List<JSONObject> live = new ArrayList<>();
            for (JSONObject e : all) if (e.optLong("at") >= cutoff) live.add(e);
            all = live;
            all.add(entry);
            while (all.size() > MAX) all.remove(0);
            write(context, all);
        } catch (Exception ignored) {
            // Deliberately silent: an error path must never print a message body.
        }
    }

    public static synchronized List<JSONObject> list(Context context) { return read(context); }

    public static synchronized JSONObject get(Context context, String key) { return find(read(context), key); }

    /** Records the outcome of a send: the server status the commit produced, or empty when it was already there. */
    public static synchronized void markSent(Context context, String key, String serverStatus) {
        set(context, key, "send", "sent");
        if (serverStatus != null && !serverStatus.isEmpty()) set(context, key, "server", serverStatus);
    }

    /** The person pressed confirm: the decision is local first, so it survives being offline. */
    public static synchronized boolean markConfirmPending(Context context, String key) {
        JSONObject e = get(context, key);
        if (e == null) return false;
        if ("synced".equals(e.optString("confirm"))) return false;
        set(context, key, "confirm", "pending");
        set(context, key, "confirmAt", System.currentTimeMillis());
        set(context, key, "block", 0);
        return true;
    }

    /** The server took the decision. */
    public static synchronized void markConfirmed(Context context, String key) {
        set(context, key, "confirm", "synced");
        set(context, key, "server", "Reviewed");
        set(context, key, "block", 0);
    }

    /** The record was already decided elsewhere (web, or a newer version), so there is nothing left to send. */
    public static synchronized void markConfirmDone(Context context, String key) {
        set(context, key, "confirm", "decided");
        set(context, key, "block", 0);
    }

    /** The sync stopped on a server answer; the decision stays pending and is retried on the next sync. */
    public static synchronized void markBlocked(Context context, String key, int code) {
        set(context, key, "block", code);
    }

    /** {total, pending}: what the screens show without reading every entry. */
    public static synchronized JSONObject counts(Context context) {
        JSONObject o = new JSONObject();
        int pending = 0;
        List<JSONObject> all = read(context);
        for (JSONObject e : all) if ("pending".equals(e.optString("confirm"))) pending++;
        try { o.put("total", all.size()).put("pending", pending); } catch (Exception ignored) { }
        return o;
    }

    /** Same 30-day window as the server: what the shop no longer keeps, the phone does not keep either. */
    public static synchronized int purge(Context context, long cutoffMs) {
        List<JSONObject> keep = new ArrayList<>();
        int dropped = 0;
        for (JSONObject e : read(context)) {
            if (e.optLong("at") < cutoffMs) { dropped++; continue; }
            keep.add(e);
        }
        if (dropped > 0) write(context, keep);
        return dropped;
    }

    // ---------- internals ----------

    private static void set(Context context, String key, String field, Object value) {
        List<JSONObject> all = read(context);
        JSONObject e = find(all, key);
        if (e == null) return;
        try { e.put(field, value); } catch (Exception ignored) { }
        write(context, all);
    }

    private static JSONObject find(List<JSONObject> all, String key) {
        if (key == null) return null;
        for (JSONObject e : all) if (key.equals(e.optString("key"))) return e;
        return null;
    }

    /** The sender's name is free text out of a message: control characters and angle brackets never survive. */
    private static String cleanName(String privateJson) {
        try {
            if (privateJson == null || privateJson.isEmpty()) return "";
            String v = new JSONObject(privateJson).optString("counterpartyName", "");
            StringBuilder sb = new StringBuilder();
            for (int i = 0; i < v.length() && sb.length() < MAX_NAME; i++) {
                char ch = v.charAt(i);
                if (ch == '<' || ch == '>' || ch < 0x20 || ch == 0x7f) continue;
                sb.append(ch);
            }
            return sb.toString().trim();
        } catch (Exception e) { return ""; }
    }

    private static List<JSONObject> read(Context context) {
        List<JSONObject> out = new ArrayList<>();
        try (BufferedReader r = new BufferedReader(new InputStreamReader(context.openFileInput(FILE), StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (line.isEmpty()) continue;
                try { out.add(new JSONObject(SecretBox.open(context, line))); } catch (Exception ignored) { }
            }
        } catch (Exception ignored) { }
        return out;
    }

    private static void write(Context context, List<JSONObject> entries) {
        try (FileOutputStream out = context.openFileOutput(FILE, Context.MODE_PRIVATE)) {
            for (JSONObject e : entries) out.write((SecretBox.seal(context, e.toString()) + "\n").getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }
}
