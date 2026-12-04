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
 * Capture health notices and an alert when the server confirms a new transfer in the wallet inbox.
 * No arrival notice carries an amount, a name, a number or a reference.
 */
final class CaptureNotice {
    static final String CHANNEL = "captures";
    static final String ARRIVAL_CHANNEL = "capture_arrivals";
    private static final String PREFS = "connect-notify";
    private static final String FAIL_AT = "fail_notice_at";
    private static final int ID_STANDING = 71000;
    private static final int ID_FAIL = 71001;
    private static final int ID_ARRIVAL = 71002;
    private static final long FAIL_EVERY_MS = 24L * 60 * 60 * 1000;

    private CaptureNotice() {}

    /** Check both the app switch and this specific notification channel, not just the runtime grant. */
    static boolean allowed(Context c) { return appAllowed(c) && !channelBlocked(c); }

    private static boolean appAllowed(Context c) {
        if (Build.VERSION.SDK_INT >= 33
                && c.checkSelfPermission("android.permission.POST_NOTIFICATIONS") != PackageManager.PERMISSION_GRANTED) {
            return false;
        }
        return androidx.core.app.NotificationManagerCompat.from(c).areNotificationsEnabled();
    }

    static boolean arrivalAllowed(Context c) { return appAllowed(c) && !blocked(c, ARRIVAL_CHANNEL); }

    static boolean channelBlocked(Context c) { return blocked(c, CHANNEL); }

    private static boolean blocked(Context c, String id) {
        if (Build.VERSION.SDK_INT < 26) return false;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        NotificationChannel channel = nm == null ? null : nm.getNotificationChannel(id);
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

    /** Presentation only, and deliberately generic even on devices that show private notices. */
    static void arrived(Context c) {
        try {
            if (!appAllowed(c)) return;
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            if (Build.VERSION.SDK_INT >= 26) {
                NotificationChannel channel = nm.getNotificationChannel(ARRIVAL_CHANNEL);
                if (channel == null) {
                    channel = new NotificationChannel(ARRIVAL_CHANNEL, c.getString(R.string.notice_arrival_channel),
                            NotificationManager.IMPORTANCE_DEFAULT);
                    channel.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
                    nm.createNotificationChannel(channel);
                } else if (channel.getImportance() == NotificationManager.IMPORTANCE_NONE) {
                    return;
                }
            }
            PendingIntent inbox = PendingIntent.getActivity(c, ID_ARRIVAL, NotificationAccessActivity.inboxIntent(c)
                            .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
            Notification.Builder b = Build.VERSION.SDK_INT >= 26
                    ? new Notification.Builder(c, ARRIVAL_CHANNEL) : new Notification.Builder(c)
                        .setDefaults(Notification.DEFAULT_SOUND);
            nm.notify(ID_ARRIVAL, b.setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(c.getString(R.string.notice_arrival_title))
                    .setContentText(c.getString(R.string.notice_arrival_text))
                    .setContentIntent(inbox).setAutoCancel(true).setShowWhen(false)
                    .setVisibility(Notification.VISIBILITY_PRIVATE).build());
        } catch (Exception ignored) {
            // The server has already stored the item; a disabled or broken notification isn't a sync failure.
        }
    }

    /** Capture was turned off or the phone unpaired: nothing on the phone has anything left to say. */
    static void clearAll(Context c) {
        clearStanding(c);
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) { nm.cancel(ID_FAIL); nm.cancel(ID_ARRIVAL); }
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
