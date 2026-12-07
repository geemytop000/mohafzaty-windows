package com.mohafzatypro.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Handler;
import android.os.Looper;
import android.provider.Telephony;
import android.telephony.SmsMessage;
import java.util.concurrent.atomic.AtomicBoolean;

/** Only new SMS from the Android system, after a separate informed opt-in and QR pairing. */
public final class PlaySmsCaptureReceiver extends BroadcastReceiver {
    static boolean enabled(Context c) {
        return c.getSharedPreferences("play-sms-consent", Context.MODE_PRIVATE).getBoolean("on", false)
                && CaptureState.smsGranted(c) && CaptureState.configured(c)
                && "paired".equals(CaptureState.pairState(c));
    }
    static void setEnabled(Context c, boolean on) {
        c.getSharedPreferences("play-sms-consent", Context.MODE_PRIVATE).edit().putBoolean("on", on).apply();
    }

    @Override public void onReceive(Context c, Intent intent) {
        if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction()) || !enabled(c)) return;
        final Context app = c.getApplicationContext();
        final String binding = CaptureState.binding(app);
        if (binding.isEmpty()) return;
        try {
            SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (parts == null || parts.length == 0 || parts[0] == null) return;
            final String sender = parts[0].getOriginatingAddress();
            if (!WalletSenders.isWalletSender(app, sender)) return;
            StringBuilder body = new StringBuilder();
            for (SmsMessage part : parts) {
                if (part == null || !java.util.Objects.equals(sender, part.getOriginatingAddress())) return;
                String fragment = part.getMessageBody();
                if (fragment == null || fragment.length() > 1000 - body.length()) return;
                body.append(fragment);
            }
            if (body.length() == 0) return;
            final PendingResult result = goAsync();
            final Handler handler = new Handler(Looper.getMainLooper());
            final AtomicBoolean done = new AtomicBoolean();
            final Runnable timeout = () -> { if (done.compareAndSet(false, true)) result.finish(); };
            handler.postDelayed(timeout, 8000);
            try {
                ParseBridge.get().parse(app, body.toString(), "", sender, json -> {
                    if (!done.compareAndSet(false, true)) return;
                    handler.removeCallbacks(timeout);
                    try {
                        if (enabled(app) && binding.equals(CaptureState.binding(app))) {
                            org.json.JSONObject parsed = new org.json.JSONObject(json);
                            // Discard promotions, unsupported and ambiguous messages; no unmatched stubs leave this phone.
                            if ("parsed".equals(parsed.optString("status")))
                                CaptureSink.handle(app, binding, json, sender, null);
                        }
                    } catch (Exception ignored) {
                        // Nothing from an SMS may be logged.
                    } finally { result.finish(); }
                });
            } catch (RuntimeException e) {
                handler.removeCallbacks(timeout);
                timeout.run();
            }
        } catch (RuntimeException ignored) {
            // Neither the body nor the sender is logged.
        }
    }
}
