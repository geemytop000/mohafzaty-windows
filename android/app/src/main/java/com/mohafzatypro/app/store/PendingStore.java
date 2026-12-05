package com.mohafzatypro.app.store;

import android.content.Context;
import android.util.AtomicFile;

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
    private static final String EXCLUDED = "excluded";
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
        try (BufferedReader r = openQueue(queue(context))) {
            String line;
            while ((line = r.readLine()) != null) {
                if (line.isEmpty()) continue;
                try { out.add(SecretBox.open(context, line)); } catch (Exception ignored) { }
            }
        } catch (Exception ignored) { }
        return out;
    }

    private static AtomicFile queue(Context context) {
        return new AtomicFile(new File(context.getFilesDir(), FILE));
    }

    private static BufferedReader openQueue(AtomicFile file) throws java.io.FileNotFoundException {
        return new BufferedReader(new InputStreamReader(file.openRead(), StandardCharsets.UTF_8));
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
        for (String text : list(context)) {
            try {
                if (binding.equals(new JSONObject(text).optString("binding"))) return true;
            } catch (Exception ignored) { }
        }
        return false;
    }

    public static synchronized List<String> list(Context context) {
        List<String> active = new ArrayList<>();
        for (String text : read(context)) {
            try {
                if (!new JSONObject(text).optBoolean(EXCLUDED)) active.add(text);
            } catch (Exception ignored) { }
        }
        return active;
    }

    public static synchronized int count(Context context) { return list(context).size(); }

    public enum ExcludeResult { EXCLUDED, NOT_FOUND, FAILED }

    /**
     * Mark only the selected record; keep its encrypted dedupe key until normal expiry.
     * Copy all other ciphertext unchanged, even if it cannot currently be decoded. No network.
     */
    public static synchronized ExcludeResult exclude(Context context, String binding, String id) {
        if (binding == null || binding.isEmpty() || id == null || id.isEmpty()) return ExcludeResult.NOT_FOUND;
        AtomicFile file = queue(context);
        List<String> lines = new ArrayList<>();
        boolean changed = false;
        try (BufferedReader r = openQueue(file)) {
            String line;
            while ((line = r.readLine()) != null) {
                JSONObject entry = null;
                if (!changed && !line.isEmpty()) {
                    try { entry = new JSONObject(SecretBox.open(context, line)); }
                    catch (Exception ignored) { /* Leave unrelated/unreadable ciphertext untouched. */ }
                }
                if (entry != null && id.equals(entry.optString("id")) && binding.equals(entry.optString("binding"))) {
                    if (entry.optBoolean(EXCLUDED)) return ExcludeResult.NOT_FOUND;
                    line = SecretBox.seal(context, entry.put(EXCLUDED, true).toString());
                    changed = true;
                }
                lines.add(line);
            }
        } catch (java.io.FileNotFoundException e) {
            return file.getBaseFile().exists() ? ExcludeResult.FAILED : ExcludeResult.NOT_FOUND;
        } catch (Exception e) { return ExcludeResult.FAILED; }
        if (!changed) return ExcludeResult.NOT_FOUND;
        FileOutputStream out = null;
        try {
            out = file.startWrite();
            for (String line : lines) out.write((line + "\n").getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
            file.finishWrite(out);
            out = null;
            // AtomicFile may only log a rename failure; don't report success unless the mark is readable.
            for (String text : read(context)) {
                try {
                    JSONObject entry = new JSONObject(text);
                    if (id.equals(entry.optString("id")) && binding.equals(entry.optString("binding"))
                            && entry.optBoolean(EXCLUDED)) return ExcludeResult.EXCLUDED;
                } catch (Exception ignored) { }
            }
            return ExcludeResult.FAILED;
        } catch (Exception e) {
            if (out != null) file.failWrite(out);
            return ExcludeResult.FAILED;
        }
    }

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
