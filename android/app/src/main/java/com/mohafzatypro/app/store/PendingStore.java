package com.mohafzatypro.app.store;

import android.content.Context;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.util.UUID;

/**
 * Encrypted, app-private queue of parsed results waiting for the server. It holds fields only:
 * a message body is refused here, so no code path can put message text on disk.
 */
public final class PendingStore {
    private static final String FILE = "connect-pending.jsonl";
    private static final String[] FORBIDDEN = {"rawText", "text", "body", "message"};

    private PendingStore() {}

    public static synchronized void append(Context context, String summaryJson, String privateJson) throws Exception {
        JSONObject summary = new JSONObject(summaryJson == null ? "{}" : summaryJson);
        for (String key : FORBIDDEN) {
            if (summary.has(key)) throw new IllegalArgumentException("raw_text_not_allowed");
        }
        JSONObject entry = new JSONObject();
        entry.put("id", UUID.randomUUID().toString());
        entry.put("at", System.currentTimeMillis());
        entry.put("summary", summary);
        entry.put("private", new JSONObject(privateJson == null || privateJson.isEmpty() ? "{}" : privateJson));
        String sealed = SecretBox.seal(context, entry.toString());
        try (FileOutputStream out = context.openFileOutput(FILE, Context.MODE_APPEND)) {
            out.write((sealed + "\n").getBytes(StandardCharsets.UTF_8));
        }
    }

    public static synchronized int count(Context context) {
        File file = new File(context.getFilesDir(), FILE);
        if (!file.exists()) return 0;
        int n = 0;
        try (BufferedReader r = new BufferedReader(new InputStreamReader(context.openFileInput(FILE), StandardCharsets.UTF_8))) {
            while (r.readLine() != null) n++;
        } catch (Exception e) {
            return 0;
        }
        return n;
    }
}
