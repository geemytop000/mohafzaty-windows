package com.mohafzatypro.app;

import android.app.Activity;
import android.content.Intent;
import android.graphics.Color;
import android.os.Bundle;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import org.json.JSONObject;

/**
 * Setup screen for automatic capture. It explains what is read and what is never kept, opens Android's own
 * notification-access screen, and shows state and counters only. It never shows a message and never receives one.
 */
public class NotificationAccessActivity extends Activity {
    private WebView web;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        // The screen shows the shop's capture state; screenshots and the recents thumbnail stay blocked.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);
        NetworkMonitor.registerOnce(this);
        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(true);      // the page is a local asset
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(false);
        s.setSaveFormData(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setBlockNetworkLoads(true);    // the page is local; the only network use is the bridge, on demand
        web.setBackgroundColor(Color.parseColor("#f4f6f8"));
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient());
        setContentView(web);
        web.loadUrl("file:///android_asset/connect/notification-access.html");
    }

    @Override protected void onResume() {
        super.onResume();
        if (web != null) web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
    }

    private final class Bridge {
        @JavascriptInterface public String status() {
            try {
                JSONObject o = new JSONObject(CaptureState.statusJson(NotificationAccessActivity.this));
                o.put("granted", CaptureState.listenerEnabled(NotificationAccessActivity.this));
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        /** Asks Android for the SMS permissions; the system dialog does the talking, then the page reloads state. */
        @JavascriptInterface public void requestSmsPermissions() {
            runOnUiThread(() -> requestPermissions(
                    new String[]{android.Manifest.permission.RECEIVE_SMS, android.Manifest.permission.READ_SMS},
                    SMS_REQ));
        }

        @JavascriptInterface public void openSettings() {
            runOnUiThread(() -> {
                try { startActivity(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")); }
                catch (Exception e) { toast(getString(R.string.connect_capture_settings_failed)); }
            });
        }

        @JavascriptInterface public void syncNow() { ConnectClient.flushQueue(NotificationAccessActivity.this); }

        @JavascriptInterface public void openApp() {
            runOnUiThread(() -> {
                try { startActivity(new Intent(NotificationAccessActivity.this,
                        com.google.androidbrowserhelper.trusted.LauncherActivity.class)); }
                catch (Exception e) { toast(getString(R.string.connect_capture_settings_failed)); }
            });
        }

        /**
         * Pairs this phone with a shop. orgId and code come from the QR the shop screen shows. The phone makes its
         * own login, redeems the one-time code, and stores the login sealed. Blocks, so the page calls it async.
         */
        @JavascriptInterface public boolean pair(String orgId, String code) {
            return ConnectClient.pair(NotificationAccessActivity.this, orgId, code);
        }

        /** Manual route: a device account made by the seed script (email and password). */
        @JavascriptInterface public boolean saveDevice(String orgId, String email, String password) {
            try {
                if (orgId == null || email == null || password == null || orgId.isEmpty() || email.isEmpty() || password.isEmpty()) return false;
                CaptureState.setDevice(NotificationAccessActivity.this, orgId.trim(), email.trim(), password);
                return true;
            } catch (Exception ex) { return false; }
        }

        @JavascriptInterface public void unpair() {
            try { CaptureState.setDevice(NotificationAccessActivity.this, null, null, null); } catch (Exception ignored) { }
        }
    }

    private static final int SMS_REQ = 7717;

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        if (req == SMS_REQ && web != null) {
            web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
        }
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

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
