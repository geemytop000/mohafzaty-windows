package com.mohafzatypro.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import com.mohafzatypro.app.store.ReviewStore;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.List;

/**
 * The phone's review screen: the records this phone captured, with amount and sender, and one action per
 * record — confirm it. The decision is written locally first, so it works with no connection at all, and the
 * sync sends it when there is one. The page is a local asset and receives fields only, never message text.
 *
 * Opened from the capture notification (one record in focus) or from the setup screen (the whole list).
 */
public class ReviewActivity extends Activity {
    static final String EXTRA_KEY = "record_key";
    private static final int NOTIFY_REQ = 9911;
    private WebView web;
    private volatile String focusKey = "";

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        // This screen shows a customer's name: screenshots and the recents thumbnail stay blocked.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        focusKey = keyOf(getIntent());
        NetworkMonitor.registerOnce(this);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(true);       // the page is a local asset
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(false);
        s.setDatabaseEnabled(false);
        s.setSaveFormData(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setBlockNetworkLoads(true);     // the page is local; every network call goes through the bridge
        web.setBackgroundColor(Color.parseColor("#f4f6f8"));
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient());
        setContentView(web);
        web.loadUrl("file:///android_asset/connect/review.html");
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        focusKey = keyOf(intent);
        reload();
    }

    @Override protected void onResume() {
        super.onResume();
        reload();
        new Thread(() -> {
            UpdateChecker.check(ReviewActivity.this, false);
            runOnUiThread(ReviewActivity.this::reload);
        }, "connect-update-check").start();
    }

    private static String keyOf(Intent i) {
        String k = i == null ? null : i.getStringExtra(EXTRA_KEY);
        return k == null ? "" : k;
    }

    private final class Bridge {
        /** Everything the page draws, fields only. Newest first. */
        @JavascriptInterface public String records() {
            try {
                JSONObject o = new JSONObject();
                o.put("showAmount", CaptureNotice.showAmount(ReviewActivity.this));
                o.put("notifyGranted", CaptureNotice.allowed(ReviewActivity.this));
                o.put("paired", CaptureState.configured(ReviewActivity.this));
                o.put("pairState", CaptureState.pairState(ReviewActivity.this));
                o.put("focus", focusKey);
                o.put("counts", ReviewStore.counts(ReviewActivity.this));
                o.put("sync", ConnectClient.syncStatus(ReviewActivity.this));
                o.put("queued", com.mohafzatypro.app.store.PendingStore.list(ReviewActivity.this).size());
                o.put("update", UpdateChecker.statusJson(ReviewActivity.this));
                JSONArray items = new JSONArray();
                List<JSONObject> all = ReviewStore.list(ReviewActivity.this);
                for (int i = all.size() - 1; i >= 0; i--) {
                    JSONObject e = all.get(i);
                    JSONObject s = e.optJSONObject("summary");
                    JSONObject it = new JSONObject();
                    it.put("key", e.optString("key"));
                    it.put("at", e.optLong("at"));
                    it.put("amountMinor", s == null ? 0 : s.optLong("amountMinor", 0));
                    it.put("provider", s == null ? "" : s.optString("provider", ""));
                    it.put("kind", s == null ? "" : s.optString("kind", ""));
                    it.put("direction", s == null ? "" : s.optString("direction", ""));
                    it.put("last4", s == null ? "" : s.optString("counterpartyLast4", ""));
                    it.put("confidence", s == null ? 0 : s.optInt("confidence", 0));
                    it.put("band", s == null ? "" : s.optString("confidenceBand", ""));
                    it.put("feeMinor", s == null || s.isNull("feeMinor") ? -1 : s.optLong("feeMinor", -1));
                    it.put("name", e.optString("name", ""));
                    it.put("send", e.optString("send", ""));
                    it.put("server", e.optString("server", ""));
                    it.put("confirm", e.optString("confirm", ""));
                    it.put("confirmAt", e.optLong("confirmAt", 0));
                    it.put("block", e.optInt("block", 0));
                    items.put(it);
                }
                o.put("items", items);
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        /**
         * The person confirmed this record on the phone. The decision is written locally now, so it holds with
         * no connection, and a background sync sends it when the server will take it.
         */
        @JavascriptInterface public boolean confirm(String key) {
            if (key == null || key.isEmpty()) return false;
            if (!ReviewStore.markConfirmPending(ReviewActivity.this, key)) return false;
            CaptureNotice.cancel(ReviewActivity.this, key);
            // A full pass, so a record still sitting in the send queue goes up first and the confirm lands on it.
            ConnectClient.syncNow(ReviewActivity.this, ReviewActivity.this::reload);
            return true;
        }

        @JavascriptInterface public void sync() {
            ConnectClient.syncNow(ReviewActivity.this, ReviewActivity.this::reload);
        }

        @JavascriptInterface public void setShowAmount(boolean on) { CaptureNotice.setShowAmount(ReviewActivity.this, on); }

        /** Same update card as the setup screen: look for a newer build, download it, install it. */
        @JavascriptInterface public void checkUpdate(boolean force) {
            new Thread(() -> {
                UpdateChecker.check(ReviewActivity.this, force);
                runOnUiThread(ReviewActivity.this::reload);
            }, "connect-update-check").start();
        }

        @JavascriptInterface public void installUpdate() { UpdateInstaller.start(ReviewActivity.this); }

        @JavascriptInterface public boolean installReady() { return UpdateInstaller.launch(ReviewActivity.this); }

        /** Asks Android 13+ for the notification permission; the system dialog does the talking. */
        @JavascriptInterface public void requestNotifications() {
            runOnUiThread(() -> {
                if (Build.VERSION.SDK_INT >= 33) {
                    requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, NOTIFY_REQ);
                }
            });
        }

        @JavascriptInterface public void openSetup() {
            runOnUiThread(() -> {
                try { startActivity(new Intent(ReviewActivity.this, NotificationAccessActivity.class)); }
                catch (Exception ignored) { }
            });
        }

        @JavascriptInterface public void close() { runOnUiThread(ReviewActivity.this::finish); }
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        if (req == NOTIFY_REQ) reload();
    }

    private void reload() {
        if (web != null) web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
    }

    @Override protected void onDestroy() {
        if (web != null) {
            web.loadUrl("about:blank");
            web.removeJavascriptInterface("AndroidBridge");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
