package com.mohafzatypro.app;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;

import com.mohafzatypro.app.store.PendingStore;

/**
 * Flushes the encrypted queue the moment connectivity returns, so capture keeps working fully offline
 * and the phone catches up on its own. Registered once per process.
 */
final class NetworkMonitor {
    private static boolean registered;

    private NetworkMonitor() {}

    static synchronized void registerOnce(Context c) {
        if (registered) return;
        final Context app = c.getApplicationContext();
        try {
            ConnectivityManager cm = (ConnectivityManager) app.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null) return;
            cm.registerDefaultNetworkCallback(new ConnectivityManager.NetworkCallback() {
                @Override public void onAvailable(Network network) {
                    long cutoff = System.currentTimeMillis() - 30L * 24 * 60 * 60 * 1000; // the server's 30-day window
                    PendingStore.purgeOlderThan(app, cutoff);
                    com.mohafzatypro.app.store.ReviewStore.purge(app, cutoff);
                    ConnectClient.flushQueue(app);
                }
            });
            registered = true;
        } catch (Exception ignored) { }
    }
}
