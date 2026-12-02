package com.mohafzatypro.app;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.provider.Telephony;
import android.telephony.SmsMessage;

/**
 * The SMS path: a wallet SMS arrives, its sender is verified against the allowlist BEFORE anything reads
 * the body, and only then the same bundled engine parses it, in memory, exactly like the other paths.
 * The text is never stored, never logged and never sent. SMS_RECEIVED is a protected broadcast that only
 * the system can send, so an app on the device cannot fake a sender into this receiver; sender IDs can be
 * spoofed upstream on the network, which is why verification here is a filter and every gate still applies.
 */
public class SmsCaptureReceiver extends BroadcastReceiver {
    private static final int MAX_TEXT = 1000; // the engine refuses longer input; do not even hand it over

    @Override public void onReceive(Context context, Intent intent) {
        try {
            if (intent == null || !Telephony.Sms.Intents.SMS_RECEIVED_ACTION.equals(intent.getAction())) return;
            SmsMessage[] parts = Telephony.Sms.Intents.getMessagesFromIntent(intent);
            if (parts == null || parts.length == 0) return;
            String sender = parts[0].getOriginatingAddress();
            if (!WalletSenders.isWalletSender(context, sender)) return; // rejected before any parsing
            StringBuilder body = new StringBuilder();
            for (SmsMessage p : parts) {
                if (p != null && p.getMessageBody() != null) body.append(p.getMessageBody());
            }
            String text = body.toString();
            if (text.isEmpty() || text.length() > MAX_TEXT) return;
            String line = SmsLineHint.lastFour(context, intent);
            String binding = CaptureState.binding(context);
            ParseBridge.get().parse(context, text, "", sender == null ? "" : sender,
                    json -> CaptureSink.handle(context, binding, json, sender == null ? "" : sender, line));
        } catch (Exception ignored) {
            // Deliberately silent: an error path must never print a message body.
        }
    }
}
