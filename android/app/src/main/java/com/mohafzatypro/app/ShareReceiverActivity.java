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

import com.mohafzatypro.app.store.PendingStore;

import org.json.JSONObject;

/**
 * Receives a shared wallet SMS and shows what would be recorded, before anything is stored.
 *
 * The message is parsed on this device by the same engine the tests cover (assets/connect/parse-bundle.js,
 * built from connect/src). The text is handed to the local page in memory, is never placed in a URL,
 * an Intent extra, a file, the clipboard or a log, and the page hands back only the parsed fields.
 */
public class ShareReceiverActivity extends Activity {
    private WebView web;
    private String pendingText;

    @Override protected void onCreate(Bundle state) {
        super.onCreate(state);
        // The preview can show a customer's name and phone number, so screenshots and the recents thumbnail are blocked.
        getWindow().setFlags(WindowManager.LayoutParams.FLAG_SECURE, WindowManager.LayoutParams.FLAG_SECURE);

        Intent intent = getIntent();
        String text = intent == null ? null : intent.getStringExtra(Intent.EXTRA_TEXT);
        if (intent != null) intent.removeExtra(Intent.EXTRA_TEXT); // the share Intent keeps no copy
        if (text == null || text.trim().isEmpty()) { finish(); return; }
        pendingText = text;
        text = null;

        web = new WebView(this);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(false);
        s.setAllowContentAccess(false);
        s.setDomStorageEnabled(false);
        s.setDatabaseEnabled(false);
        s.setSaveFormData(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setBlockNetworkLoads(true); // the screen is local; it needs no network at all
        web.setBackgroundColor(Color.parseColor("#f4f6f8"));
        web.clearHistory();
        web.addJavascriptInterface(new Bridge(), "AndroidBridge");
        web.setWebViewClient(new WebViewClient() {
            @Override public void onPageFinished(WebView view, String url) {
                String message = pendingText;
                pendingText = null; // one use only
                if (message == null) return;
                view.evaluateJavascript("window.__parse(" + JSONObject.quote(message) + ","
                        + JSONObject.quote("") + "," + JSONObject.quote(orgSalt()) + ")", null);
            }
        });
        setContentView(web);
        captureBinding = CaptureState.binding(this);
        web.loadUrl("file:///android_asset/connect/share.html");
    }

    /** Per-organisation salt for the reference and balance hashes. Replaced by the paired device's salt later. */
    private String orgSalt() { return ""; }

    private String captureBinding = "";

    private final class Bridge {
        @JavascriptInterface public void save(final String summaryJson, final String privateJson, final String key) {
            try {
                // The key is the same one automatic capture computes, so sharing a message that was already
                // captured does not create a second record.
                boolean added = PendingStore.appendIfNew(ShareReceiverActivity.this, captureBinding, key, summaryJson, privateJson);
                // one route for every capture: the record goes to the shop's web inbox, where it is reviewed
                if (added) ConnectClient.syncSoon(ShareReceiverActivity.this);
                if (!added) {
                    runOnUiThread(() -> { toast(getString(R.string.connect_duplicate)); finish(); });
                    return;
                }
                runOnUiThread(() -> { toast(getString(R.string.connect_saved)); finish(); });
            } catch (Exception e) {
                runOnUiThread(() -> { toast(getString(R.string.connect_save_failed)); finish(); });
            }
        }
        @JavascriptInterface public void cancel() { runOnUiThread(ShareReceiverActivity.this::finish); }
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    @Override protected void onDestroy() {
        if (web != null) {
            captureBinding = CaptureState.binding(this);
        web.loadUrl("about:blank"); // drops the page and the parsed values with it
            web.removeJavascriptInterface("AndroidBridge");
            web.destroy();
            web = null;
        }
        pendingText = null;
        super.onDestroy();
    }
}
