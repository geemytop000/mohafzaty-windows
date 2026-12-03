package com.mohafzatypro.app;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;

/**
 * The phone's own notifications, and only two of them: one quiet standing line while capture is active, and
 * one notice when records have been waiting to sync for too long. A captured transaction posts nothing: it is
 * already on its way to the shop's web inbox, and that is where it is reviewed and confirmed.
 *
 * Neither notice carries an amount, a name, a number or a reference.
 */
final class CaptureNotice {
    static final String CHANNEL = "captures";
    private static final String PREFS = "connect-notify";
    private static final String FAIL_AT = "fail_notice_at";
    private static final int ID_STANDING = 71000;
    private static final int ID_FAIL = 71001;
    private static final long FAIL_EVERY_MS = 24L * 60 * 60 * 1000;

    private CaptureNotice() {}

    /** Check both the app switch and this specific notification channel, not just the runtime grant. */
    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33
                && c.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return androidx.core.app.NotificationManagerCompat.from(c).areNotificationsEnabled()
                && !channelBlocked(c);
    }

    static boolean channelBlocked(Context c) {
        if (Build.VERSION.SDK_INT < 26) return false;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = nm == null ? null : nm.getNotificationChannel(CHANNEL);
        return channel != null && channel.getImportance() == NotificationManager.IMPORTANCE_NONE;
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.notice_channel),
                NotificationManager.IMPORTANCE_LOW);
        ch.setDescription(c.getString(R.string.notice_channel_desc));
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.setShowBadge(false);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    /** The standing line: capture is on. Silent, updated in place, never a per-transaction chime. */
    static void standing(Context c) {
        try {
            if (!allowed(c)) return;
            if (!CaptureState.listenerEnabled(c) && !CaptureState.smsGranted(c)) return;
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            ensureChannel(c);
            nm.notify(ID_STANDING, builder(c)
                    .setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(c.getString(R.string.notice_standing_title))
                    .setContentText(c.getString(R.string.notice_standing_text))
                    .setContentIntent(openSetup(c))
                    .setOngoing(true).setOnlyAlertOnce(true).setShowWhen(false)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .build());
        } catch (Exception ignored) {
            // A notification is a convenience; never let it break a capture.
        }
    }

    static void clearStanding(Context c) {
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(ID_STANDING);
        } catch (Exception ignored) { }
    }

    /**
     * Records have been waiting too long. One quiet notice, at most once a day, with a count only: it says the
     * connection to the shop is not going through, which is the one thing a person must act on.
     */
    static void syncStuck(Context c, int waiting) {
        try {
            if (waiting <= 0 || !allowed(c)) return;
            SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
            long now = System.currentTimeMillis();
            if (now - p.getLong(FAIL_AT, 0) < FAIL_EVERY_MS) return;
            p.edit().putLong(FAIL_AT, now).apply();
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            ensureChannel(c);
            nm.notify(ID_FAIL, builder(c)
                    .setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(c.getString(R.string.notice_fail_title))
                    .setContentText(c.getString(R.string.notice_fail_text, waiting))
                    .setContentIntent(openSetup(c))
                    .setAutoCancel(true).setOnlyAlertOnce(true)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .build());
        } catch (Exception ignored) { }
    }

    /** Capture was turned off or the phone unpaired: nothing on the phone has anything left to say. */
    static void clearAll(Context c) {
        clearStanding(c);
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(ID_FAIL);
        } catch (Exception ignored) { }
    }

    private static PendingIntent openSetup(Context c) {
        Intent i = new Intent(c, NotificationAccessActivity.class)
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(c, 1, i, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    private static Notification.Builder builder(Context c) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CHANNEL) : new Notification.Builder(c);
    }
}
