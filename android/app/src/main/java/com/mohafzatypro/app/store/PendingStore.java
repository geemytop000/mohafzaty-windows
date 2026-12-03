package com.mohafzatypro.app.store;

import android.content.Context;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.UUID;

/**
 * Encrypted, app-private queue of parsed results waiting for the server. It holds fields only:
 * a message body is refused here, so no code path can put message text on disk.
 *
 * Each entry carries the idempotency key the engine computed from the financial fields. The notification
 * capture and a manual share of the same message produce the same key, so the second one never queues.
 */
public final class PendingStore {
    private static final String FILE = "connect-pending.jsonl";
    private static final String[] FORBIDDEN = {"rawText", "text", "body", "message"};

    private PendingStore() {}

    private static void append(Context context, String binding, String key, String summaryJson, String privateJson) throws Exception {
        JSONObject summary = new JSONObject(summaryJson == null ? "{}" : summaryJson);
        for (String k : FORBIDDEN) {
            if (summary.has(k)) throw new IllegalArgumentException("raw_text_not_allowed");
        }
        JSONObject entry = new JSONObject();
        entry.put("id", UUID.randomUUID().toString());
        entry.put("key", key);
        entry.put("binding", binding);
        entry.put("at", System.currentTimeMillis());
        entry.put("summary", summary);
        entry.put("private", new JSONObject(privateJson == null || privateJson.isEmpty() ? "{}" : privateJson));
        String sealed = SecretBox.seal(context, entry.toString());
        try (FileOutputStream out = context.openFileOutput(FILE, Context.MODE_APPEND)) {
            out.write((sealed + "\n").getBytes(StandardCharsets.UTF_8));
        }
    }

    /** Adds the entry only if this key is not queued already. Returns false for a duplicate. */
    public static synchronized boolean appendIfNew(Context context, String binding, String key, String summaryJson, String privateJson) throws Exception {
        if (key == null || key.isEmpty()) throw new IllegalArgumentException("key_required");
        if (hasKey(context, binding, key)) return false;
        append(context, binding, key, summaryJson, privateJson);
        return true;
    }

    private static List<String> read(Context context) {
        List<String> out = new ArrayList<>();
        File file = new File(context.getFilesDir(), FILE);
        if (!file.exists()) return out;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(context.openFileInput(FILE), StandardCharsets.UTF_8))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (line.isEmpty()) continue;
                try { out.add(SecretBox.open(context, line)); } catch (Exception ignored) { }
            }
        } catch (Exception ignored) { }
        return out;
    }

    private static boolean hasKey(Context context, String binding, String key) {
        if (key == null || key.isEmpty()) return false;
        for (String e : read(context)) {
            try {
                JSONObject entry = new JSONObject(e);
                if (binding.equals(entry.optString("binding")) && key.equals(entry.optString("key"))) return true;
            } catch (Exception ignored) { }
        }
        return false;
    }

    public static synchronized boolean hasBinding(Context context, String binding) {
        for (String text : read(context)) {
            try {
                if (binding.equals(new JSONObject(text).optString("binding"))) return true;
            } catch (Exception ignored) { }
        }
        return false;
    }

    public static synchronized List<String> list(Context context) { return read(context); }

    public static synchronized int count(Context context) { return read(context).size(); }

    public static synchronized void remove(Context context, String id) {
        if (id == null || id.isEmpty()) return;
        List<String> keep = new ArrayList<>();
        for (String e : read(context)) {
            try {
                if (!id.equals(new JSONObject(e).optString("id"))) keep.add(SecretBox.seal(context, e));
            } catch (Exception ignored) { }
        }
        write(context, keep);
    }

    /** Local retention: an entry that could not be sent for 30 days is dropped, like the server's window. */
    public static synchronized int purgeOlderThan(Context context, long cutoffMs) {
        List<String> keep = new ArrayList<>();
        int dropped = 0;
        for (String e : read(context)) {
            try {
                JSONObject o = new JSONObject(e);
                if (o.optLong("at") < cutoffMs) { dropped++; continue; }
                keep.add(SecretBox.seal(context, e));
            } catch (Exception ignored) { }
        }
        if (dropped > 0) write(context, keep);
        return dropped;
    }

    private static void write(Context context, List<String> sealedLines) {
        try (FileOutputStream out = context.openFileOutput(FILE, Context.MODE_PRIVATE)) {
            for (String sealed : sealedLines) out.write((sealed + "\n").getBytes(StandardCharsets.UTF_8));
        } catch (Exception ignored) { }
    }
}
