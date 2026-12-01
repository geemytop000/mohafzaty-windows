package com.mohafzatypro.app;

import android.content.Context;

import com.mohafzatypro.app.store.PendingStore;

import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;

/**
 * One landing place for a parsed capture, whatever path read it (SMS or notification): the same counters,
 * the same dedupe key and the same queue. A message captured twice by any two paths is still one record.
 *
 * A message the engine could not turn into a transaction is not dropped silently: it queues as a stub that
 * carries a sender label, the time and a reason code only, so the shop's web inbox can show it as needing
 * review. A stub never carries an amount, a message body, a phone number or a reference.
 */
final class CaptureSink {
    private CaptureSink() {}

    static void handle(Context context, String json, String sender) {
        handle(context, json, sender, null);
    }

    static void handle(Context context, String json, String sender, String smsLine) {
        if (json == null) { CaptureState.bump(context, "unknown"); CaptureState.recordReject(context, "bridge:no_result"); return; }
        JSONObject o;
        try { o = new JSONObject(json); } catch (org.json.JSONException bad) {
            // The page answered with something that is not a result (for example the word null after a script error).
            CaptureState.bump(context, "unknown");
            CaptureState.recordReject(context, "bridge:bad_json");
            return;
        }
        try {
            String status = o.optString("status");
            String reason = o.optString("reason");
            // Every message that does not become a record leaves its status and reason code (never the text).
            if ("blocked".equals(status)) { CaptureState.bump(context, "blocked"); CaptureState.recordReject(context, "blocked:" + reason); return; }
            if (!"parsed".equals(status)) {
                CaptureState.bump(context, "unknown");
                CaptureState.recordReject(context, status + ":" + reason);
                String provider = o.optString("reviewProvider");
                if ("unknown".equals(status) && "financial_template".equals(reason)
                        && WalletSenders.isWalletSender(context, sender)
                        && provider.matches("[a-z_]{1,40}")) stub(context, provider);
                return;
            }
            CaptureState.markCaptured(context);
            String key = o.optString("key");
            JSONObject summary = o.optJSONObject("summary");
            JSONObject priv = o.optJSONObject("private");
            if (summary != null && smsLine != null) {
                String parsedLine = summary.optString("walletLast4", "");
                if (!smsLine.equals(parsedLine)) {
                    // A SIM suggests a line; conflicting evidence must go back to the reviewer.
                    summary.put("walletLast4", parsedLine.isEmpty() || "null".equals(parsedLine) ? smsLine : JSONObject.NULL);
                    summary.put("confidence", Math.min(summary.optDouble("confidence", 0), 89));
                    if ("high".equals(summary.optString("confidenceBand"))) summary.put("confidenceBand", "review");
                }
            }
            // The same key is used by every path and by a manual share, so one transaction is one record.
            boolean added = PendingStore.appendIfNew(context, key,
                    summary == null ? "{}" : summary.toString(), priv == null ? "{}" : priv.toString());
            if (!added) { CaptureState.bump(context, "duplicates"); return; }
            CaptureState.bump(context, "captured");
            CaptureState.bump(context, "queued");
            if (CaptureState.configured(context)) ConnectClient.syncSoon(context);
        } catch (Exception ignored) {
            // Deliberately silent: an error path must never print a message body.
        }
    }

    /** A validated financial source with unknown content yields only a review stub. */
    private static void stub(Context context, String provider) {
        try {
            if (!CaptureState.configured(context)) return;
            String key = java.util.UUID.randomUUID().toString();
            JSONObject s = new JSONObject();
            s.put("provider", provider).put("kind", "unknown").put("direction", "none").put("amountMinor", 0)
                    .put("receivedAt", now()).put("confidence", 0).put("confidenceBand", "low")
                    .put("ruleId", "unparsed:financial_template");
            if (!PendingStore.appendIfNew(context, key, s.toString(), "{}")) return;
            CaptureState.bump(context, "stub");
            CaptureState.bump(context, "queued");
            ConnectClient.syncSoon(context);
        } catch (Exception ignored) {
            // Deliberately silent: an error path must never print a message body.
        }
    }

    private static String now() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }
}
