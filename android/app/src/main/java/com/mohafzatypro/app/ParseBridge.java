package com.mohafzatypro.app;

import android.content.Context;
import android.graphics.Color;
import android.os.Handler;
import android.os.HandlerThread;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONObject;
import org.json.JSONTokener;

import java.util.ArrayDeque;

/**
 * Headless parse bridge for automatic capture: one WebView on its own thread, running the same bundled
 * engine as the share screen. Network loads are blocked and the page makes no request, so a parse can
 * never send anything anywhere. The message text is handed in memory and is not kept after the call.
 */
public final class ParseBridge {
    public interface Callback { void onResult(String json); }

    private static ParseBridge instance;
    public static synchronized ParseBridge get() { if (instance == null) instance = new ParseBridge(); return instance; }

    private HandlerThread thread;
    private Handler handler;
    private WebView web;
    private boolean ready;
    private Context app;
    private final ArrayDeque<Runnable> waiting = new ArrayDeque<>();

    private ParseBridge() {}

    public void parse(final Context context, final String text, final String orgSalt, final String sender, final Callback cb) {
        final Context appContext = context.getApplicationContext();
        ensure(appContext);
        final String js = "window.__parseForCapture(" + JSONObject.quote(text) + ","
                + JSONObject.quote(new java.util.Date().toInstant().toString()) + ","
                + JSONObject.quote(orgSalt == null ? "" : orgSalt) + ","
                + JSONObject.quote(sender == null ? "" : sender) + ")";
        runWhenReady(() -> web.evaluateJavascript(js, value -> {
            String out = value;
            try {
                Object v = new JSONTokener(value == null ? "null" : value).nextValue();
                out = v == null ? null : v.toString();
            } catch (Exception ignored) { /* keep the raw value */ }
            if (cb != null) cb.onResult(out);
        }));
    }

    private synchronized void ensure(Context context) {
        if (handler != null) return;
        app = context;
        thread = new HandlerThread("connect-parse");
        thread.start();
        handler = new Handler(thread.getLooper());
        handler.post(() -> {
            WebView w = new WebView(app);
            WebSettings s = w.getSettings();
            s.setJavaScriptEnabled(true);
            s.setAllowFileAccess(true); // the page is a local asset
            s.setAllowContentAccess(false);
            s.setDomStorageEnabled(false);
            s.setDatabaseEnabled(false);
            s.setSaveFormData(false);
            s.setCacheMode(WebSettings.LOAD_NO_CACHE);
            s.setBlockNetworkLoads(true); // no network from the parse page at all
            w.setBackgroundColor(Color.TRANSPARENT);
            w.setWebViewClient(new WebViewClient() {
                @Override public void onReceivedError(WebView view, int code, String description, String failingUrl) {
                    CaptureState.recordReject(app, "bridge:page_error_" + code);
                }
                @Override public void onPageFinished(WebView view, String url) {
                    handler.post(() -> {
                        ready = true;
                        while (!waiting.isEmpty()) waiting.pollFirst().run();
                    });
                }
            });
            w.loadUrl("file:///android_asset/connect/parse.html");
            web = w;
        });
        // If the page never loads, the queued work is dropped and counted: nothing is retried forever.
        handler.postDelayed(() -> {
            if (!ready && !waiting.isEmpty()) { waiting.clear(); CaptureState.bump(app, "failed"); CaptureState.recordReject(app, "bridge:page_timeout"); }
        }, 8000);
    }

    /**
     * Runs the built-in synthetic sample through the same on-device parser the live messages use and stores only
     * the verdict (ok or fail plus a reason code). Nothing is counted, queued or sent. Gives up after 12 seconds.
     */
    public void selfTest(final Context context) {
        final Context appContext = context.getApplicationContext();
        ensure(appContext);
        final java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean(false);
        handler.postDelayed(() -> {
            if (done.compareAndSet(false, true)) CaptureState.recordSelfTest(appContext, false, "timeout");
        }, 12000);
        runWhenReady(() -> web.evaluateJavascript("window.__selfTest ? window.__selfTest() : null", value -> {
            if (!done.compareAndSet(false, true)) return;
            try {
                Object v = new JSONTokener(value == null ? "null" : value).nextValue();
                if (v == null || JSONObject.NULL.equals(v)) { CaptureState.recordSelfTest(appContext, false, "no_result"); return; }
                JSONObject o = new JSONObject(v.toString());
                CaptureState.recordSelfTest(appContext, o.optBoolean("ok"), o.optString("reason"));
            } catch (Exception e) {
                CaptureState.recordSelfTest(appContext, false, "bad_json");
            }
        }));
    }

    private void runWhenReady(Runnable r) {
        handler.post(() -> { if (ready) r.run(); else waiting.add(r); });
    }
}
