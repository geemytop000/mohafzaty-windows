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
    private android.app.AlertDialog excludeDialog;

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
        web.loadUrl("file:///android_asset/connect/notification-access.html"
                + (wantsUpdate(getIntent()) ? "#updcard" : ""));
        if (state == null) handleUpdateDownload(getIntent());
        finishWalletDirect(getIntent());
    }

    @Override protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        handleUpdateDownload(intent);
        if (web != null && wantsUpdate(intent)) {
            web.evaluateJavascript("window.focusWalletUpdates && window.focusWalletUpdates()", null);
        }
        finishWalletDirect(intent);
    }

    private static boolean wantsUpdate(Intent intent) {
        android.net.Uri uri = intent == null ? null : intent.getData();
        return updateHost(uri) && ("/update".equals(uri.getPath()) || "/update-download".equals(uri.getPath()));
    }

    private static boolean updateHost(android.net.Uri uri) {
        return uri != null && "mohafzatypro-capture".equals(uri.getScheme())
                && "setup".equals(uri.getEncodedAuthority());
    }

    private void handleUpdateDownload(Intent intent) {
        android.net.Uri uri = intent == null ? null : intent.getData();
        if (BuildConfig.DEBUG || intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())
                || !updateHost(uri) || !"/update-download".equals(uri.getPath()) || uri.getFragment() != null) return;
        // Only an integer version hint is accepted. Never read a URL, checksum, or installer command here.
        String query = uri.getEncodedQuery();
        if (query == null || !query.matches("version=[1-9][0-9]{0,9}")) return;
        try {
            int expected = Integer.parseInt(query.substring("version=".length()));
            UpdateInstaller.requestFromNotice(this, expected);
        } catch (NumberFormatException ignored) { }
    }

    @Override protected void onResume() {
        super.onResume();
        ConnectClient.syncSoon(this);
        if (web != null) web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
        try { CaptureNotice.standing(this); } catch (Throwable ignored) { }
    }

    /** Open the existing official wallet task at the inbox. No extra account or pairing service. */
    static Intent inboxIntent(android.content.Context context) {
        Intent intent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(
                BuildConfig.WEB_BASE_URL + "/app/?walletAndroid=" + (BuildConfig.DEBUG ? "preview" : "official")
                        + "&walletCode=" + BuildConfig.VERSION_CODE + "#inbox"));
        intent.addCategory(Intent.CATEGORY_BROWSABLE);
        intent.setClassName(context, "com.google.androidbrowserhelper.trusted.LauncherActivity");
        return intent;
    }

    private final class Bridge {
        @JavascriptInterface public String status() {
            try {
                JSONObject o = new JSONObject(CaptureState.statusJson(NotificationAccessActivity.this));
                o.put("granted", CaptureState.listenerEnabled(NotificationAccessActivity.this));
                o.put("update", UpdateChecker.statusJson(NotificationAccessActivity.this));
                o.put("simSupported", SmsLineHint.supported());
                o.put("simPermission", SmsLineHint.allowed(NotificationAccessActivity.this));
                o.put("notifyGranted", CaptureNotice.arrivalAllowed(NotificationAccessActivity.this));
                android.os.PowerManager power = getSystemService(android.os.PowerManager.class);
                if (power != null) o.put("batteryExempt", power.isIgnoringBatteryOptimizations(getPackageName()));
                android.app.job.JobScheduler scheduler = getSystemService(android.app.job.JobScheduler.class);
                if (scheduler != null && android.os.Build.VERSION.SDK_INT >= 24) {
                    o.put("backgroundScheduled", scheduler.getPendingJob(SyncJobService.JOB_ID) != null);
                }
                o.put("sync", ConnectClient.syncStatus(NotificationAccessActivity.this));
                o.put("pairBusy", pairBusy);
                o.put("walletDirect", BuildConfig.WALLET_QR_DIRECT);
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

        @JavascriptInterface public void syncNow() { ConnectClient.syncNow(NotificationAccessActivity.this, null); }

        @JavascriptInterface public String pendingReview(int offset) {
            return ConnectClient.pendingReview(NotificationAccessActivity.this,offset).toString();
        }

        @JavascriptInterface public String retryPending(String id) {
            return ConnectClient.retryPending(NotificationAccessActivity.this,id,result -> {
                if (web != null) web.evaluateJavascript(
                        "window.pendingRetryResult && window.pendingRetryResult(" + JSONObject.quote(result) + ")", null);
            });
        }


        @JavascriptInterface public void confirmExcludePending(String id) {
            if (!PendingReview.validId(id)) return;
            final String binding = CaptureState.binding(NotificationAccessActivity.this);
            runOnUiThread(() -> {
                if (isFinishing() || isDestroyed() || (excludeDialog != null && excludeDialog.isShowing())) return;
                if (binding.isEmpty() || !binding.equals(CaptureState.binding(NotificationAccessActivity.this))) {
                    showExcludeResult("unavailable");
                    return;
                }
                excludeDialog = new android.app.AlertDialog.Builder(NotificationAccessActivity.this)
                        .setTitle("استبعاد المعاملة المعلّقة؟")
                        .setMessage("الموبايل هيوقّف إرسال المعاملة دي للدفتر. الاستبعاد مش بيلغي التحويل نفسه، ومش بيغيّر الرصيد أو أي عملية سجّلتها قبل كده.")
                        .setNegativeButton("رجوع", null)
                        .setPositiveButton("استبعاد", (dialog, which) -> {
                            String status = ConnectClient.excludePending(NotificationAccessActivity.this,binding,id,
                                    NotificationAccessActivity.this::showExcludeResult);
                            if (!"started".equals(status)) showExcludeResult(status);
                        }).show();
            });
        }

        /** Ask for the Android grant once, then show its own notification settings. */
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
                Intent fallback = new Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        android.net.Uri.fromParts("package", getPackageName(), null));
                Intent settings = fallback;
                if (android.os.Build.VERSION.SDK_INT >= 26) {
                    android.app.NotificationManager nm = getSystemService(android.app.NotificationManager.class);
                    boolean channelExists = nm != null && nm.getNotificationChannel(CaptureNotice.ARRIVAL_CHANNEL) != null;
                    boolean channelSettings = channelExists && androidx.core.app.NotificationManagerCompat
                            .from(NotificationAccessActivity.this).areNotificationsEnabled();
                    settings = new Intent(channelSettings ? android.provider.Settings.ACTION_CHANNEL_NOTIFICATION_SETTINGS
                            : android.provider.Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(android.provider.Settings.EXTRA_APP_PACKAGE, getPackageName());
                    if (channelSettings) settings.putExtra(android.provider.Settings.EXTRA_CHANNEL_ID, CaptureNotice.ARRIVAL_CHANNEL);
                }
                try { startActivity(settings); }
                catch (android.content.ActivityNotFoundException ignored) { startActivity(fallback); }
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
        @JavascriptInterface public void beginWalletDirectPairing() {
            runOnUiThread(() -> {
                if (!BuildConfig.WALLET_QR_DIRECT || pairBusy || CaptureState.orgId(NotificationAccessActivity.this) != null) return;
                try {
                    String challenge = WalletDirectPairing.begin(NotificationAccessActivity.this);
                    Intent next = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(
                            BuildConfig.WEB_BASE_URL + "/app/?walletAndroid=official#wallet-direct=" + challenge));
                    next.setClassName(NotificationAccessActivity.this, "com.google.androidbrowserhelper.trusted.LauncherActivity");
                    startActivity(next);
                } catch (Exception ignored) {
                    WalletDirectPairing.clear(NotificationAccessActivity.this);
                    pairError = "network";
                    reload();
                }
            });
        }

        /** Opens the camera scanner. The scanned text goes to the pairing code only, never to the page. */
        @JavascriptInterface public void scanPair() {
            runOnUiThread(() -> new IntentIntegrator(NotificationAccessActivity.this)
                    .setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                    .setPrompt(getString(R.string.pair_scan_prompt))
                    .setBeepEnabled(false).setOrientationLocked(true).initiateScan());
        }

        /** Looks for a newer build. force = the person pressed the button; otherwise at most every few hours. */
        @JavascriptInterface public void checkUpdate(boolean force) {
            new Thread(() -> {
                UpdateChecker.check(NotificationAccessActivity.this, force);
                runOnUiThread(NotificationAccessActivity.this::reload);
            }).start();
        }

        /** Downloads the published build, verifies its sha256, and offers it to Android's installer. */
        @JavascriptInterface public void installUpdate() { UpdateInstaller.start(NotificationAccessActivity.this); }

        /** Hands the already downloaded and verified file to the installer. */
        @JavascriptInterface public boolean installReady() { return UpdateInstaller.launch(NotificationAccessActivity.this); }

        /** The install guide is bundled, so it works offline. */
        @JavascriptInterface public void openGuide() {
            runOnUiThread(() -> startActivity(new Intent(NotificationAccessActivity.this, InstallGuideActivity.class)));
        }

        @JavascriptInterface public void refreshPair() {
            new Thread(() -> ConnectClient.refreshPairState(NotificationAccessActivity.this)).start();
        }

        @JavascriptInterface public void unpair() {
            WalletDirectPairing.clear(NotificationAccessActivity.this);
            pairError = "";
            CaptureState.setPairState(NotificationAccessActivity.this, "none");
            try { CaptureState.setDevice(NotificationAccessActivity.this, null, null, null); } catch (Exception ignored) { }
        }
    }

    private static final int SIM_NUMBER_REQ = 4107;
    private static final int SMS_REQ = 7717;
    private static final int NOTIFY_REQ = 9911;
    static final String WEB_INBOX_URL = "https://mohafzaty-pro.web.app/";
    private volatile boolean pairBusy = false;
    private volatile String pairError = "";

    private void finishWalletDirect(Intent intent) {
        if (!BuildConfig.WALLET_QR_DIRECT || intent == null || !Intent.ACTION_VIEW.equals(intent.getAction())) return;
        android.net.Uri link = intent.getData();
        if (link == null || !"https".equals(link.getScheme()) || !"mohafzatypro.com".equals(link.getHost())
                || !"/capture-link/".equals(link.getPath()) || link.getEncodedQuery() != null || pairBusy) return;
        String fragment = link.getFragment();
        if (fragment == null || !fragment.matches("[A-Za-z0-9_-]{30,700}") || CaptureState.orgId(this) != null) return;
        try {
            byte[] bytes = android.util.Base64.decode(fragment, android.util.Base64.URL_SAFE | android.util.Base64.NO_WRAP);
            String payload = new String(bytes, java.nio.charset.StandardCharsets.UTF_8);
            JSONObject env = new JSONObject(payload);
            final String[] contents = parseQr(payload);
            if (contents == null || env.optInt("v") != 2 || !contents[2].equals(FirebaseConfig.projectId(this,true))) return;
            final String proof = WalletDirectPairing.take(this, env.optString("challenge"));
            if (proof == null) { pairError = "bad_code"; reload(); return; }
            pairBusy = true; pairError = "";
            reload();
            new Thread(() -> {
                String reason = ConnectClient.pairWithReason(this,contents[0],contents[1],contents[2],proof);
                pairError = "ok".equals(reason) ? "" : reason;
                pairBusy = false;
                runOnUiThread(this::reload);
            },"wallet-direct").start();
        } catch (Exception ignored) { pairError = "bad_code"; reload(); }
    }

    /** QR text: {"v":1,"org":...,"code":...,"project":...}. Anything else is refused as a bad code. */
    private static String[] parseQr(String text) {
        try {
            JSONObject q = new JSONObject(text == null ? "" : text.trim());
            int version = q.optInt("v");
            if (version != 1 && version != 2) return null;
            String org = q.optString("org", q.optString("o")), code = q.optString("code", q.optString("c")), project = q.optString("project", q.optString("p"));
            if (org.isEmpty() || code.isEmpty()) return null;
            if (version == 2 && (project.isEmpty() || !org.contains("~") || !code.matches("[a-f0-9]{64}"))) return null;
            if (version == 1 && (org.contains("~") || !code.matches("[A-Fa-f0-9]{32}"))) return null;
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
        if (web != null) web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
    }

    @Override public void onRequestPermissionsResult(int req, String[] perms, int[] results) {
        super.onRequestPermissionsResult(req, perms, results);
        if ((req == SMS_REQ || req == NOTIFY_REQ || req == SIM_NUMBER_REQ) && web != null) {
            web.evaluateJavascript("document.dispatchEvent(new Event('visibilitychange'))", null);
        }
    }

    private void toast(String message) { Toast.makeText(this, message, Toast.LENGTH_LONG).show(); }

    private void showExcludeResult(String status) {
        if (web != null && !isDestroyed()) web.evaluateJavascript(
                "window.pendingExcludeResult && window.pendingExcludeResult(" + JSONObject.quote(status) + ")", null);
    }

    @Override protected void onDestroy() {
        if (excludeDialog != null) { excludeDialog.dismiss(); excludeDialog = null; }
        if (web != null) {
            web.loadUrl("about:blank");
            web.removeJavascriptInterface("AndroidBridge");
            web.destroy();
            web = null;
        }
        super.onDestroy();
    }
}
