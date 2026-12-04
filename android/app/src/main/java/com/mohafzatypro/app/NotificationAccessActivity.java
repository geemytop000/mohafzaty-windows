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

import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;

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
        captureInForeground = true;
        scheduleCaptureCheck(0);
        reload();
        try { CaptureNotice.standing(this); } catch (Throwable ignored) { }
    }

    @Override protected void onPause() {
        captureInForeground = false;
        captureHandler.removeCallbacks(captureCheck);
        super.onPause();
    }

    /** Fixed destination shared by the setup screen and the system arrival alert. */
    static Intent inboxIntent(android.content.Context context) {
        boolean walletInbox = !BuildConfig.WALLET_CAPTURE_API_ORIGIN.isEmpty();
        String url = walletInbox ? BuildConfig.WEB_BASE_URL + "/app/?walletAndroid=pilot-v4#inbox" : WEB_INBOX_URL;
        Intent i = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(url));
        i.addCategory(Intent.CATEGORY_BROWSABLE);
        if (walletInbox) i.setClassName(context, "com.google.androidbrowserhelper.trusted.LauncherActivity");
        return i;
    }

    private final class Bridge {
        @JavascriptInterface public String status() {
            try {
                JSONObject o = new JSONObject(CaptureState.statusJson(NotificationAccessActivity.this));
                o.put("pilotSynthetic", true);
                o.put("granted", CaptureState.listenerEnabled(NotificationAccessActivity.this));
                o.put("update", UpdateChecker.statusJson(NotificationAccessActivity.this));
                o.put("simSupported", SmsLineHint.supported());
                o.put("simPermission", SmsLineHint.allowed(NotificationAccessActivity.this));
                o.put("notifyGranted", CaptureNotice.allowed(NotificationAccessActivity.this));
                android.os.PowerManager power = getSystemService(android.os.PowerManager.class);
                if (power != null) o.put("batteryExempt", power.isIgnoringBatteryOptimizations(getPackageName()));
                android.app.job.JobScheduler scheduler = getSystemService(android.app.job.JobScheduler.class);
                if (scheduler != null && android.os.Build.VERSION.SDK_INT >= 24) {
                    o.put("backgroundScheduled", scheduler.getPendingJob(SyncJobService.JOB_ID) != null);
                }
                o.put("sync", ConnectClient.syncStatus(NotificationAccessActivity.this));
                o.put("pairBusy", pairBusy);
                o.put("walletPairPending", CapturePairingRequest.read(NotificationAccessActivity.this) != null);
                o.put("walletCaptureEnabled", !BuildConfig.WALLET_CAPTURE_API_ORIGIN.isEmpty());
                o.put("pairError", pairError);
                return o.toString();
            } catch (Exception e) { return "{}"; }
        }

        /** Asks Android for the SMS permissions; the system dialog does the talking, then the page reloads state. */
        @JavascriptInterface public void requestSmsPermissions() {
            runOnUiThread(() -> requestPermissions(
                    new String[]{android.Manifest.permission.RECEIVE_SMS, android.Manifest.permission.READ_SMS},
                    SMS_REQ));
        }

        @JavascriptInterface public void requestSimNumber() {
            runOnUiThread(() -> {
                if (SmsLineHint.supported()) {
                    requestPermissions(new String[]{SmsLineHint.permission()}, SIM_NUMBER_REQ);
                }
            });
        }

        @JavascriptInterface public void openBatterySettings() {
            runOnUiThread(() -> {
                try {
                    startActivity(new Intent(android.provider.Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                } catch (android.content.ActivityNotFoundException ignored) {
                    startActivity(new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            android.net.Uri.fromParts("package", getPackageName(), null)));
                }
            });
        }

        @JavascriptInterface public void openSettings() {
            runOnUiThread(() -> {
                try { startActivity(new Intent("android.settings.ACTION_NOTIFICATION_LISTENER_SETTINGS")); }
                catch (Exception e) { toast(getString(R.string.connect_capture_settings_failed)); }
            });
        }

        /** Runs the built-in synthetic sample through the on-device parser; the verdict shows in the status. */
        @JavascriptInterface public void runSelfTest() {
            try { ParseBridge.get().selfTest(NotificationAccessActivity.this); } catch (Throwable ignored) { }
        }

        @JavascriptInterface public String sendPilotSample(boolean repeat) {
            if (!CaptureState.configured(NotificationAccessActivity.this)) return "";
            final String binding = CaptureState.binding(NotificationAccessActivity.this);
            final String sender = "VF-Cash";
            final android.content.SharedPreferences samples = getSharedPreferences("synthetic-notice-samples", MODE_PRIVATE);
            final String ref;
            final String date;
            if (repeat) {
                ref = samples.getString("last_reference", "");
                date = samples.getString("last_date", "");
                if (ref.isEmpty() || date.isEmpty()) return "";
            } else {
                String candidate;
                final java.security.SecureRandom rng = new java.security.SecureRandom();
                do {
                    candidate = "028" + (100000000 + rng.nextInt(900000000));
                } while (candidate.equals(samples.getString("last_reference", "")));
                ref = candidate;
                java.text.SimpleDateFormat format = new java.text.SimpleDateFormat("HH:mm dd-MM-yy", java.util.Locale.US);
                format.setTimeZone(java.util.TimeZone.getTimeZone("Africa/Cairo"));
                date = format.format(new java.util.Date());
                if (!samples.edit().putString("last_reference", ref).putString("last_date", date).commit()) return "";
            }
            final String sample = "تم استلام مبلغ 50 جنيه من رقم 01000000001 المسجل بإسم Test Person على رقم محفظتك 01000002222. رصيدك الحالي: 150 جنيه تاريخ العملية: " + date + " رقم العملية: " + ref + " تابع كل مصروفاتك من تاريخ المعاملات على أبليكشن أنا فودافون http://vf.eg/ vfcash";
            ParseBridge.get().parse(NotificationAccessActivity.this, sample, "", sender,
                    json -> CaptureSink.handle(NotificationAccessActivity.this, binding, json, sender, "2222"));
            return ref;
        }

        @JavascriptInterface public void syncNow() { ConnectClient.syncNow(NotificationAccessActivity.this, null); }

        /** Opens the runtime grant once, then Android's own notification controls. */
        @JavascriptInterface public void requestNotifications() {
            runOnUiThread(() -> {
                String permission = "android.permission.POST_NOTIFICATIONS";
                android.content.SharedPreferences asked = getSharedPreferences("connect-ui", MODE_PRIVATE);
                if (android.os.Build.VERSION.SDK_INT >= 33
                        && checkSelfPermission(permission) != android.content.pm.PackageManager.PERMISSION_GRANTED
                        && (!asked.getBoolean("asked-notifications", false) || shouldShowRequestPermissionRationale(permission))) {
                    asked.edit().putBoolean("asked-notifications", true).apply();
                    requestPermissions(new String[]{permission}, NOTIFY_REQ);
                    return;
                }
                Intent appSettings = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        android.net.Uri.fromParts("package", getPackageName(), null));
                Intent settings = appSettings;
                if (android.os.Build.VERSION.SDK_INT >= 26) {
                    boolean channel = androidx.core.app.NotificationManagerCompat.from(NotificationAccessActivity.this)
                            .areNotificationsEnabled() && CaptureNotice.channelBlocked(NotificationAccessActivity.this);
                    settings = new Intent(channel ? android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS
                            : android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                    if (channel) settings.putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, CaptureNotice.CHANNEL);
                }
                try { startActivity(settings); }
                catch (android.content.ActivityNotFoundException e) { startActivity(appSettings); }
            });
        }

        /** The standing line is posted from the screen too, so it is there as soon as capture is on. */
        @JavascriptInterface public void refreshStanding() { try { CaptureNotice.standing(NotificationAccessActivity.this); } catch (Throwable ignored) { } }

        /** Opens the shop's web inbox in the browser. A fixed https address, never one taken from a page. */
        @JavascriptInterface public void openApp() {
            runOnUiThread(() -> {
                try {
                    startActivity(inboxIntent(NotificationAccessActivity.this));
                } catch (Exception e) { toast(getString(R.string.connect_open_inbox_failed)); }
            });
        }

        /**
         * Pairs this phone with a shop. orgId and code come from the QR the shop screen shows. The phone makes its
         * own login, redeems the one-time code, and stores the login sealed. Blocks, so the page calls it async.
         */
        @JavascriptInterface public boolean pair(String orgId, String code) {
            return ConnectClient.pair(NotificationAccessActivity.this, orgId, code);
        }

        @JavascriptInterface public boolean matchesBoundShop(String target) {
            String bound = CaptureState.orgId(NotificationAccessActivity.this);
            return bound == null || bound.equals(target);
        }

        /** Manual route: a device account made by the seed script (email and password). */
        @JavascriptInterface public boolean saveDevice(String orgId, String email, String password) {
            try {
                if (orgId == null || email == null || password == null || orgId.isEmpty() || email.isEmpty() || password.isEmpty()) return false;
                CaptureState.setDevice(NotificationAccessActivity.this, orgId.trim(), email.trim(), password);
                return true;
            } catch (Exception ex) { return false; }
        }

        @JavascriptInterface public void authorizeWalletCapture() {
            runOnUiThread(() -> beginWalletCapture());
        }

        /** Opens the camera scanner. The scanned text goes to the pairing code only, never to the page. */
        @JavascriptInterface public void scanPair() {
            runOnUiThread(() -> new IntentIntegrator(NotificationAccessActivity.this)
                    .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                    .setPrompt(getString(R.string.pair_scan_prompt))
                    .setBeepEnabled(false).setOrientationLocked(true).initiateScan());
        }

        /** Looks for a newer build. force = the person pressed the button; otherwise at most every few hours. */
        @JavascriptInterface public void checkUpdate(boolean force) { }

        /** Downloads the published build, verifies its sha256, and offers it to Android's installer. */
        @JavascriptInterface public void installUpdate() { /* Updates disabled in the pilot. */ }

        /** Hands the already downloaded and verified file to the installer. */
        @JavascriptInterface public boolean installReady() { return false; }

        /** The install guide is bundled, so it works offline. */
        @JavascriptInterface public void openGuide() {
            runOnUiThread(() -> startActivity(new Intent(NotificationAccessActivity.this, InstallGuideActivity.class)));
        }

        @JavascriptInterface public void refreshPair() {
            new Thread(() -> ConnectClient.refreshPairState(NotificationAccessActivity.this)).start();
        }

        @JavascriptInterface public void cancelWalletPairing() {
            runOnUiThread(() -> {
                CapturePairingRequest.clear(NotificationAccessActivity.this, null);
                captureHandler.removeCallbacks(captureCheck);
                observingWalletPairing = false;
                pairBusy = false;
                pairError = "";
                reload();
            });
        }

        @JavascriptInterface public void unpair() {
            CapturePairingRequest.clear(NotificationAccessActivity.this, null);
            pairError = "";
            CaptureState.setPairState(NotificationAccessActivity.this, "none");
            try { CaptureState.setDevice(NotificationAccessActivity.this, null, null, null); } catch (Exception ignored) { }
        }
    }

    private static final int SIM_NUMBER_REQ = 4107;
    private static final int SMS_REQ = 7717;
    private static final int NOTIFY_REQ = 9911;
    static final String WEB_INBOX_URL = BuildConfig.WEB_BASE_URL + "/app/";
    private volatile boolean pairBusy = false;
    private volatile String pairError = "";
    private boolean captureInForeground;
    private boolean observingWalletPairing;
    private static final java.util.concurrent.atomic.AtomicBoolean captureWorkerBusy = new java.util.concurrent.atomic.AtomicBoolean();
    private final android.os.Handler captureHandler = new android.os.Handler(android.os.Looper.getMainLooper());
    private final Runnable captureCheck = this::checkWalletCapture;

    private void beginWalletCapture() {
        if (pairBusy || BuildConfig.WALLET_CAPTURE_API_ORIGIN.isEmpty()
                || CapturePairingRequest.read(this) != null) return;
        CapturePairingRequest started = null;
        try {
            byte[] bytes = new byte[32];
            new java.security.SecureRandom().nextBytes(bytes);
            StringBuilder secret = new StringBuilder(64);
            for (byte b : bytes) secret.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
            String verifier = secret.toString();
            String binding = CaptureState.binding(this);
            String challenge = ConnectClient.sha256(verifier);
            Intent intent = new Intent(Intent.ACTION_VIEW,
                    android.net.Uri.parse(BuildConfig.WEB_BASE_URL + "/app/?walletAndroid=pilot-v4#capture-approval=" + challenge));
            intent.setClassName(this, "com.google.androidbrowserhelper.trusted.LauncherActivity");
            started = new CapturePairingRequest(verifier, binding,
                    System.currentTimeMillis() + CapturePairingRequest.LIFETIME_MS);
            if (!CapturePairingRequest.save(this, started)) throw new IllegalStateException();
            observingWalletPairing = true;
            pairBusy = true;
            pairError = "";
            reload();
            startActivity(intent);
        } catch (Exception e) {
            if (started != null) CapturePairingRequest.clear(this, started);
            observingWalletPairing = false;
            pairBusy = false;
            pairError = "open_approval";
            reload();
        }
    }

    private void scheduleCaptureCheck(long delay) {
        captureHandler.removeCallbacks(captureCheck);
        if (captureInForeground && !isDestroyed()) captureHandler.postDelayed(captureCheck, delay);
    }

    private void checkWalletCapture() {
        if (!captureInForeground || isDestroyed() || BuildConfig.WALLET_CAPTURE_API_ORIGIN.isEmpty()) return;
        final CapturePairingRequest request = CapturePairingRequest.read(this);
        if (request == null) {
            if (observingWalletPairing) {
                observingWalletPairing = false;
                pairBusy = false;
                reload();
            }
            return;
        }
        observingWalletPairing = true;
        if (request.expired(System.currentTimeMillis())) {
            CapturePairingRequest.clear(this, request);
            observingWalletPairing = false;
            pairBusy = false;
            pairError = "expired";
            reload();
            return;
        }
        pairBusy = true;
        reload();
        if (!captureWorkerBusy.compareAndSet(false, true)) {
            scheduleCaptureCheck(1000);
            return;
        }
        final android.content.Context app = getApplicationContext();
        new Thread(() -> {
            String result;
            try { result = ConnectClient.redeemWalletCapture(app, request); }
            catch (java.io.IOException e) { result = "network"; }
            catch (Exception e) { result = "pair_failed"; }
            finally { captureWorkerBusy.set(false); }
            final String status = result;
            final boolean retry = "pending".equals(status) || "network".equals(status);
            if (!retry) CapturePairingRequest.clear(app, request);
            runOnUiThread(() -> {
                if (isDestroyed()) return;
                if (retry && CapturePairingRequest.isCurrent(this, request)) {
                    scheduleCaptureCheck(2000);
                    return;
                }
                observingWalletPairing = CapturePairingRequest.read(this) != null;
                pairBusy = observingWalletPairing;
                pairError = "ok".equals(status) || "cancelled".equals(status) ? "" : status;
                reload();
            });
        }, "wallet-pairing").start();
    }

    /** QR text: {"v":1,"org":...,"code":...,"project":...}. Anything else is refused as a bad code. */
    private static String[] parseQr(String text) {
        try {
            JSONObject q = new JSONObject(text == null ? "" : text.trim());
            if (q.optInt("v") != 1) return null;
            String org = q.optString("org", q.optString("o")), code = q.optString("code", q.optString("c")), project = q.optString("project", q.optString("p"));
            if (org.isEmpty() || code.isEmpty()) return null;
            return new String[]{org, code.toLowerCase(), project.isEmpty() ? null : project};
        } catch (Exception e) { return null; }
    }

    @Override protected void onActivityResult(int req, int res, Intent data) {
        IntentResult r = IntentIntegrator.parseActivityResult(req, res, data);
        if (r == null) { super.onActivityResult(req, res, data); return; }
        final String text = r.getContents();
        if (text == null) return;                       // scanner closed without a code
        final String[] q = parseQr(text);
        if (q == null) { pairError = "bad_code"; reload(); return; }
        pairBusy = true; pairError = "";
        new Thread(() -> {
            String reason = ConnectClient.pairWithReason(NotificationAccessActivity.this, q[0], q[1], q[2]);
            pairError = "ok".equals(reason) ? "" : reason;
            pairBusy = false;
            runOnUiThread(this::reload);
        }).start();
    }

    private void reload() {
        if (web != null) web.evaluateJavascript("document.dispatchEvent(new Event('capture-state-changed'))", null);
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        if (req == SMS_REQ || req == NOTIFY_REQ || req == SIM_NUMBER_REQ) reload();
        if (req == NOTIFY_REQ) CaptureNotice.standing(this);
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
