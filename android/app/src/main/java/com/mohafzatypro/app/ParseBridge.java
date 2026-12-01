package com.mohafzatypro.app;

import android.content.Context;
import android.graphics.Color;
import android.os.Handler;
import android.os.Looper;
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

    private Handler handler;
    // Results leave the main thread at once: storing a record or posting a notice never runs on the UI thread.
    private final java.util.concurrent.ExecutorService results = java.util.concurrent.Executors.newSingleThreadExecutor();
    private WebView web;
    private boolean ready;
    private Context app;
    private final ArrayDeque<Runnable> waiting = new ArrayDeque<>();

    private ParseBridge() {}

    public void parse(final Context context, final String text, final String orgSalt, final String sender, final Callback cb) {
        final Context appContext = context.getApplicationContext();
        ensure(appContext);
        java.text.SimpleDateFormat clock = new java.text.SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", java.util.Locale.US);
        clock.setTimeZone(java.util.TimeZone.getTimeZone("UTC"));
        final String js = "window.__parseForCapture(" + JSONObject.quote(text) + ","
                + JSONObject.quote(clock.format(new java.util.Date())) + ","
                + JSONObject.quote(orgSalt == null ? "" : orgSalt) + ","
                + JSONObject.quote(sender == null ? "" : sender) + ")";
        runWhenReady(() -> web.evaluateJavascript(js, value -> {
            String out = value;
            try {
                Object v = new JSONTokener(value == null ? "null" : value).nextValue();
                out = v == null ? null : v.toString();
            } catch (Exception ignored) { /* keep the raw value */ }
            final String res = out;
            if (cb != null) results.execute(() -> { try { cb.onResult(res); } catch (Throwable ignored) { } });
        }));
    }

    private synchronized void ensure(Context context) {
        if (handler != null) return;
        app = context;
        // A WebView must be created and used on the main (UI) thread: Android's WebView refuses another thread, and a
        // second thread was the one structural risk in the first version of this bridge. The parse itself takes milliseconds.
        handler = new Handler(Looper.getMainLooper());
        handler.post(() -> {
          try {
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
                        while (!waiting.isEmpty()) { try { waiting.pollFirst().run(); } catch (Throwable t) { CaptureState.recordReject(app, "bridge:run_" + t.getClass().getSimpleName()); } }
                    });
                }
            });
            w.loadUrl("file:///android_asset/connect/parse.html");
            web = w;
          } catch (Throwable t) {
            // No usable WebView on this phone: say so in the status screen instead of crashing the app.
            CaptureState.recordReject(app, "bridge:webview_" + t.getClass().getSimpleName());
          }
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
      try {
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
      } catch (Throwable t) {
        try { CaptureState.recordSelfTest(context.getApplicationContext(), false, "crash_" + t.getClass().getSimpleName()); } catch (Throwable ignored) { }
      }
    }

    private void runWhenReady(Runnable r) {
        handler.post(() -> {
            if (!ready) { waiting.add(r); return; }
            try { r.run(); } catch (Throwable t) { CaptureState.recordReject(app, "bridge:run_" + t.getClass().getSimpleName()); }
        });
    }
}
