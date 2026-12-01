package com.mohafzatypro.app;

import android.app.Notification;
import android.content.ComponentName;
import android.os.Build;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * Automatic capture: a wallet message notification is read once, in memory, parsed by the bundled engine and
 * reduced to fields. The text is never stored, never logged, never put in an Intent or a URL, and never sent.
 * OTP, PIN and password messages are refused by the engine before anything is read out of them.
 */
public class WalletNotificationListener extends NotificationListenerService {
    // Messaging apps whose notifications carry wallet SMS. A provider app is added by its exact package id,
    // never by a guess: capturing the wrong app's notifications would be a privacy failure.
    private static final Set<String> ALLOWED = new HashSet<>(Arrays.asList(
            "com.google.android.apps.messaging", "com.samsung.android.messaging", "com.android.messaging",
            "com.android.mms", "com.oneplus.mms", "com.miui.smsextra"));
    private static final int MAX_PER_MINUTE = 30;
    private static final int MAX_TEXT = 1000; // the engine refuses longer input; do not even hand it over
    private final ArrayDeque<Long> recent = new ArrayDeque<>();

    @Override public void onListenerConnected() {
        CaptureState.markConnected(this);
        CaptureNotice.standing(this);
        NetworkMonitor.registerOnce(this);
        ConnectClient.syncSoon(this);
        // Update awareness without opening a screen: throttled inside the checker to once every few hours.
        new Thread(() -> UpdateChecker.check(this, false), "connect-update-check").start();
    }

    @Override public void onListenerDisconnected() {
        CaptureState.markDisconnected(this);
        if (Build.VERSION.SDK_INT >= 24) {
            try { requestRebind(new ComponentName(this, WalletNotificationListener.class)); } catch (Exception ignored) { }
        }
    }

    @Override public void onNotificationPosted(StatusBarNotification sbn) {
        try { handle(sbn); } catch (Exception ignored) {
            // Deliberately silent: an error path must never print a message body.
        }
    }

    private void handle(StatusBarNotification sbn) {
        if (sbn == null) return;
        if (getPackageName().equals(sbn.getPackageName())) return;
        if (!ALLOWED.contains(sbn.getPackageName())) return;
        Notification n = sbn.getNotification();
        if (n == null) return;
        if ((n.flags & Notification.FLAG_GROUP_SUMMARY) != 0) return; // a group summary repeats its children
        if (sbn.isOngoing()) return;
        if (!rateOk()) return;
        Bundle x = n.extras;
        if (x == null) return;
        CharSequence title = x.getCharSequence(Notification.EXTRA_TITLE);
        CharSequence text = x.getCharSequence(Notification.EXTRA_BIG_TEXT);
        if (text == null) text = x.getCharSequence(Notification.EXTRA_TEXT);
        if (text == null) {
            CharSequence[] lines = x.getCharSequenceArray(Notification.EXTRA_TEXT_LINES);
            if (lines != null && lines.length > 0) text = lines[0];
        }
        if (text == null || text.length() == 0 || text.length() > MAX_TEXT) return;
        // The notification title usually carries the sender name, which helps identify the provider.
        String sender = title == null ? "" : title.toString();
        senderLabel = sender == null || !WalletSenders.isWalletSender(this, sender) ? "" : sender;
        ParseBridge.get().parse(this, text.toString(), "", sender, this::onParsed);
    }

    private boolean rateOk() {
        long now = System.currentTimeMillis();
        while (!recent.isEmpty() && now - recent.peekFirst() > 60000) recent.pollFirst();
        if (recent.size() >= MAX_PER_MINUTE) return false;
        recent.addLast(now);
        return true;
    }

    /** Kept only for the stub label, and only when it is a verified wallet sender ID: never a contact name. */
    private String senderLabel = "";

    private void onParsed(String json) {
        // Every path lands in the same sink: same counters, same dedupe key, same queue.
        CaptureSink.handle(this, json, senderLabel);
    }
}
