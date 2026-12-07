package com.mohafzatypro.app;

import android.Manifest;
import android.app.Activity;
import android.app.AlertDialog;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.widget.Button;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.TextView;
import android.widget.Toast;
import com.google.zxing.integration.android.IntentIntegrator;
import com.google.zxing.integration.android.IntentResult;
import org.json.JSONObject;

public final class PlayCaptureActivity extends Activity {
    private static final int SMS_REQUEST = 27;
    private boolean pairing;
    private String resultMessage = "";

    static Intent ledgerIntent(Context c, boolean inbox) {
        Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(
            "https://mohafzatypro.com/app/?walletAndroid=play" + (inbox ? "#inbox" : "")));
        i.setClassName(c, "com.google.androidbrowserhelper.trusted.LauncherActivity");
        return i;
    }
    @Override protected void onCreate(Bundle b) { super.onCreate(b); }
    @Override protected void onResume() { super.onResume(); draw(); }

    private void draw() {
        if (isFinishing() || isDestroyed()) return;
        ScrollView scr = new ScrollView(this);
        scr.setFitsSystemWindows(true);
        LinearLayout body = new LinearLayout(this);
        body.setOrientation(LinearLayout.VERTICAL);
        body.setLayoutDirection(View.LAYOUT_DIRECTION_RTL);
        int space = Math.round(18 * getResources().getDisplayMetrics().density);
        body.setPadding(space, space, space, space);
        label(body, "محفظتي برو", 27);
        action(body, "افتح الدفتر", () -> startActivity(ledgerIntent(this, false)));
        label(body, "الاستقبال التلقائي للرسائل", 22);
        label(body, "اختياري. اربط موبايل التحويلات بالدفتر، وبعدها فعّل استقبال رسائل المحافظ الجديدة.", 16);
        boolean paired = CaptureState.configured(this) && "paired".equals(CaptureState.pairState(this));
        label(body, paired ? "الموبايل مربوط بالدفتر." : "الموبايل مش مربوط. من الدفتر افتح الاستقبال التلقائي واعرض كود الربط.", 16);
        if (pairing) label(body, "جارٍ ربط الموبايل…", 16);
        else if (!paired && !CaptureState.configured(this)) action(body, "امسح كود الربط", this::scan);
        if (!resultMessage.isEmpty()) label(body, resultMessage, 16);
        if (paired) {
            boolean enabled = PlaySmsCaptureReceiver.enabled(this);
            label(body, enabled ? "التقاط الرسائل شغّال." : "التقاط الرسائل متوقّف.", 16);
            action(body, enabled ? "وقّف التقاط الرسائل" : "فعّل التقاط الرسائل",
                enabled ? () -> { PlaySmsCaptureReceiver.setEnabled(this, false); draw(); } : this::disclose);
            action(body, "مزامنة العمليات الواردة", () -> {
                toast("جارٍ المزامنة…");
                ConnectClient.syncNow(this, () -> {
                    JSONObject info = ConnectClient.syncStatus(this);
                    toast(info.optString("reason").isEmpty() ? "راجع العمليات في صندوق الوارد." : "في عمليات لسه ما اتزامنتش.");
                });
            });
            if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED)
                action(body, "اسمح بتنبيه العمليات الجديدة", () -> requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, 28));
        }
        action(body, "افتح صندوق الوارد", () -> startActivity(ledgerIntent(this, true)));
        action(body, "سياسة الخصوصية", () -> startActivity(new Intent(Intent.ACTION_VIEW, Uri.parse("https://mohafzatypro.com/privacy"))));
        scr.addView(body);
        setContentView(scr);
        if (Build.VERSION.SDK_INT >= 35) {
            scr.setOnApplyWindowInsetsListener((v, insets) -> {
                android.graphics.Insets bars = insets.getInsets(android.view.WindowInsets.Type.systemBars() | android.view.WindowInsets.Type.displayCutout());
                v.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return insets;
            });
            scr.requestApplyInsets();
        }
    }
    private void disclose() {
        new AlertDialog.Builder(this).setTitle("السماح بالتقاط رسائل المحافظ")
            .setMessage("أندرويد هيسمح للتطبيق باستقبال الرسائل الجديدة حتى لو مش فاتحه. محفظتي برو بيفلترها على جهازك حسب المرسل وقالب العملية، ومش بيقرأ سجل الرسائل القديم أو إشعارات التطبيقات التانية. نص الرسالة نفسه ما بيتحفظش وما بيتبعتش. بيانات العملية المستخرجة، زي المبلغ والمرجع والأرقام أو الاسم لو ظهروا، بتترفع للدفتر المرتبط وتظهر للي له صلاحية فيه. البيانات بتستخدم للمحاسبة، مش للإعلانات. تقدر توقف الالتقاط في أي وقت؛ العمليات اللي اتلقطت قبل الإيقاف بتفضل في دفتر المراجعة أو طابور المزامنة.")
            .setNegativeButton("مش دلوقتي", null)
            .setPositiveButton("أوافق على الالتقاط", (d, w) -> {
                if (!CaptureState.configured(this) || !"paired".equals(CaptureState.pairState(this))) return;
                if (CaptureState.smsGranted(this)) { PlaySmsCaptureReceiver.setEnabled(this, true); draw(); }
                else requestPermissions(new String[]{Manifest.permission.RECEIVE_SMS}, SMS_REQUEST);
            }).show();
    }
    private void scan() {
        new IntentIntegrator(this).setDesiredBarcodeFormats(IntentIntegrator.QR_CODE)
                .setPrompt("وجّه الكاميرا لكود الربط المعروض في الدفتر").setBeepEnabled(false).initiateScan();
    }
    @Override protected void onActivityResult(int req, int res, Intent data) {
        IntentResult r = IntentIntegrator.parseActivityResult(req, res, data);
        if (r == null) { super.onActivityResult(req, res, data); return; }
        if (pairing || CaptureState.configured(this) || r.getContents() == null) return;
        try {
            if (r.getContents().length() > 512) throw new IllegalArgumentException();
            JSONObject q = new JSONObject(r.getContents().trim());
            String org = q.optString("org"), code = q.optString("code"), project = q.optString("project");
            if (q.optInt("v") != 2 || !org.matches("[A-Za-z0-9_~-]{3,130}") || !org.contains("~") ||
                    !code.matches("[a-f0-9]{64}") || !project.equals(FirebaseConfig.projectId(this, true)))
                throw new IllegalArgumentException();
            pairing = true;
            resultMessage = "";
            draw();
            Context app = getApplicationContext();
            new Thread(() -> {
                String reason = ConnectClient.pairWithReason(app, org, code, project);
                runOnUiThread(() -> {
                    pairing = false;
                    resultMessage = "ok".equals(reason) ? "الربط تم. فعّل الالتقاط لو حابب." : "الربط ما تمش. اتأكد من الاتصال واطلب كود جديد من الدفتر.";
                    draw();
                });
            }, "play-qr-pairing").start();
        } catch (Exception e) { resultMessage = "الرمز ده مش كود ربط محفظتي برو."; draw(); }
    }
    @Override public void onRequestPermissionsResult(int req, String[] p, int[] granted) {
        super.onRequestPermissionsResult(req, p, granted);
        if (req == SMS_REQUEST) PlaySmsCaptureReceiver.setEnabled(this,
             granted.length == 1 && granted[0] == PackageManager.PERMISSION_GRANTED
             && CaptureState.configured(this) && "paired".equals(CaptureState.pairState(this)));
        draw();
    }
    private void action(LinearLayout parent, String text, Runnable run) {
        Button button = new Button(this);
        button.setText(text);
        button.setOnClickListener(v -> run.run());
        parent.addView(button);
    }
    private void label(LinearLayout parent, String text, int size) {
        TextView label = new TextView(this);
        label.setText(text);
        label.setTextSize(size);
        label.setPadding(0, 8, 0, 8);
        parent.addView(label);
    }
    private void toast(String text) { Toast.makeText(this, text, Toast.LENGTH_SHORT).show(); }
}
