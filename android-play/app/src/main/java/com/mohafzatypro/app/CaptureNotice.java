package com.mohafzatypro.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.core.app.NotificationCompat;

/** App-generated alerts only. This package never listens to notifications from other apps. */
final class CaptureNotice {
    static void arrived(Context c) { show(c, 201, "وصلت عملية جديدة للمراجعة."); }
    static void syncStuck(Context c, int left) { show(c, 202, "في عمليات لسه ما اتزامنتش. افتح الدفتر للمراجعة."); }
    private static void show(Context c, int id, String message) {
        if (Build.VERSION.SDK_INT >= 33 && c.checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS)
                != PackageManager.PERMISSION_GRANTED) return;
        NotificationManager mgr = c.getSystemService(NotificationManager.class);
        if (mgr == null || !androidx.core.app.NotificationManagerCompat.from(c).areNotificationsEnabled()) return;
        String channel = "wallet-reception";
        if (Build.VERSION.SDK_INT >= 26) mgr.createNotificationChannel(
                new NotificationChannel(channel, "عمليات محفظتي برو", NotificationManager.IMPORTANCE_DEFAULT));
        PendingIntent open = PendingIntent.getActivity(c, id, PlayCaptureActivity.ledgerIntent(c, true),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        mgr.notify(id, new NotificationCompat.Builder(c, channel)
                .setSmallIcon(android.R.drawable.stat_notify_more).setContentTitle("محفظتي برو")
                .setContentText(message).setContentIntent(open).setAutoCancel(true).setOnlyAlertOnce(true)
                .setVisibility(NotificationCompat.VISIBILITY_PRIVATE).build());
    }
}
