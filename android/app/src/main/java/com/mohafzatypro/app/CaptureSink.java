package com.mohafzatypro.app;

import android.content.Context;

import com.mohafzatypro.app.store.PendingStore;

import org.json.JSONObject;

/**
 * One landing place for a parsed capture, whatever path read it (SMS or notification): the same counters,
 * the same dedupe key and the same queue. A message captured twice by any two paths is still one record.
 */
final class CaptureSink {
    private CaptureSink() {}

    static void handle(Context context, String json) {
        if (json == null) return;
        try {
            JSONObject o = new JSONObject(json);
            String status = o.optString("status");
            if ("blocked".equals(status)) { CaptureState.bump(context, "blocked"); return; }
            if (!"parsed".equals(status)) { CaptureState.bump(context, "unknown"); return; }
            CaptureState.markCaptured(context);
            String key = o.optString("key");
            JSONObject summary = o.optJSONObject("summary");
            JSONObject priv = o.optJSONObject("private");
            // The same key is used by every path and by a manual share, so one transaction is one record.
            boolean added = PendingStore.appendIfNew(context, key,
                    summary == null ? "{}" : summary.toString(), priv == null ? "{}" : priv.toString());
            if (!added) { CaptureState.bump(context, "duplicates"); return; }
            CaptureState.bump(context, "captured");
            CaptureState.bump(context, "queued");
            // The phone keeps its own copy of the fields so it can review and confirm without the web app.
            com.mohafzatypro.app.store.ReviewStore.add(context, key,
                    summary == null ? "{}" : summary.toString(), priv == null ? "{}" : priv.toString());
            CaptureNotice.post(context, key, summary);
            if (CaptureState.configured(context)) ConnectClient.flushQueue(context);
        } catch (Exception ignored) {
            // Deliberately silent: an error path must never print a message body.
        }
    }
}
