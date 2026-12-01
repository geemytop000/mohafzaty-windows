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

import org.json.JSONObject;

import java.util.Locale;

/**
 * The local notification that says a transfer was captured and is waiting for review. It is posted by the
 * phone, for the phone: no push, no server, nothing leaves the device.
 *
 * It carries fields only and never the message text: the direction (وارد / صادر) and, if the person asked for
 * it, the amount. The sender's name stays off the notification. On a locked screen the notification always
 * shows the generic line, whatever the amount setting says, because a lock screen is the one place a number
 * can be read over someone's shoulder.
 */
final class CaptureNotice {
    static final String CHANNEL = "captures";
    private static final String PREFS = "connect-notify";
    private static final String SHOW_AMOUNT = "show_amount";
    private static final int ID_BASE = 71000;
    private static final int ID_SPAN = 100000;

    private CaptureNotice() {}

    static boolean showAmount(Context c) { return p(c).getBoolean(SHOW_AMOUNT, false); }

    static void setShowAmount(Context c, boolean on) { p(c).edit().putBoolean(SHOW_AMOUNT, on).apply(); }

    private static SharedPreferences p(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    /** Whether the system will let this app post at all. Before Android 13 there is no such permission. */
    static boolean allowed(Context c) {
        if (Build.VERSION.SDK_INT < 33) return true;
        return c.checkSelfPermission("android.permission.POST_NOTIFICATIONS") == PackageManager.PERMISSION_GRANTED;
    }

    /** Pure text builder, so the preview and the phone show the same words. Returns {title, text}. */
    static String[] lines(Context c, String kind, String direction, long amountMinor, boolean showAmount) {
        String title = "in".equals(direction) ? c.getString(R.string.notice_in)
                : "out".equals(direction) ? c.getString(R.string.notice_out)
                : c.getString(R.string.notice_any);
        String body = c.getString(R.string.notice_open);
        if (showAmount && amountMinor > 0) {
            // RLM keeps the number on its own side inside an Arabic line.
            body = "\u200F" + String.format(Locale.US, "%,.2f", amountMinor / 100.0) + " "
                    + c.getString(R.string.notice_egp) + " · " + body;
        }
        return new String[]{title, body};
    }

    static void ensureChannel(Context c) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(CHANNEL) != null) return;
        NotificationChannel ch = new NotificationChannel(CHANNEL, c.getString(R.string.notice_channel),
                NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription(c.getString(R.string.notice_channel_desc));
        // The wallet SMS already made a sound a moment ago; a second chime for the same transfer is noise.
        ch.setSound(null, null);
        ch.enableVibration(false);
        ch.setShowBadge(true);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PRIVATE);
        nm.createNotificationChannel(ch);
    }

    /** Posts (or replaces) the review notification for one record. Tapping it opens that record. */
    static void post(Context c, String key, JSONObject summary) {
        try {
            if (key == null || key.isEmpty() || !allowed(c)) return;
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            ensureChannel(c);
            String kind = summary == null ? "" : summary.optString("kind");
            String direction = summary == null ? "" : summary.optString("direction");
            long amount = summary == null ? 0 : summary.optLong("amountMinor", 0);

            String[] shown = lines(c, kind, direction, amount, showAmount(c));
            String[] locked = lines(c, kind, direction, amount, false);

            Intent open = new Intent(c, ReviewActivity.class)
                    .putExtra(ReviewActivity.EXTRA_KEY, key)
                    .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            // A distinct request code per record, so the extra really is per record (PendingIntent ignores extras).
            PendingIntent tap = PendingIntent.getActivity(c, idFor(key), open,
                    PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

            Notification.Builder b = builder(c)
                    .setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(shown[0]).setContentText(shown[1])
                    .setContentIntent(tap)
                    .setAutoCancel(true).setOnlyAlertOnce(true)
                    .setVisibility(Notification.VISIBILITY_PRIVATE)
                    .setCategory(Notification.CATEGORY_TRANSPORT)
                    .setWhen(System.currentTimeMillis()).setShowWhen(true);
            // What a locked screen may show: the generic line, never the amount.
            b.setPublicVersion(builder(c)
                    .setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(locked[0]).setContentText(locked[1])
                    .build());
            nm.notify(idFor(key), b.build());
        } catch (Exception ignored) {
            // A notification is a convenience; never let it break the capture that just succeeded.
        }
    }

    /** The record was confirmed or reviewed: its notification has nothing left to say. */
    static void cancel(Context c, String key) {
        try {
            NotificationManager nm = (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null && key != null && !key.isEmpty()) nm.cancel(idFor(key));
        } catch (Exception ignored) { }
    }

    private static Notification.Builder builder(Context c) {
        return Build.VERSION.SDK_INT >= 26 ? new Notification.Builder(c, CHANNEL) : new Notification.Builder(c);
    }

    private static int idFor(String key) {
        int h = key == null ? 0 : key.hashCode();
        return ID_BASE + Math.abs(h % ID_SPAN);
    }
}
