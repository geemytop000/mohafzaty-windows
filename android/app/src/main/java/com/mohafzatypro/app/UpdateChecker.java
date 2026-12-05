package com.mohafzatypro.app;

import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.regex.Pattern;

/**
 * Update check for the direct-APK app. It reads https://mohafzatypro.com/app/latest.json and tells the person when a
 * newer build is published, with what changed. It never installs anything itself: UpdateInstaller downloads the
 * file, checks it against the sha256 in the manifest, and hands it to Android's own installer, which refuses any
 * APK not signed with the same key as the installed app.
 *
 * A manifest counts only when: schema is 1, versionCode is above the installed one, sha256 is 64 hex characters and
 * not all zeros (all zeros is the "nothing published yet" placeholder), and the APK link is https on mohafzatypro.com.
 * Anything else means "no update". A failed check says nothing and keeps the last answer.
 */
final class UpdateChecker {
    static final String MANIFEST_URL = "https://mohafzatypro.com/app/latest.json";
    private static final String PREFS = "connect-update";
    private static final long MIN_GAP_MS = 10 * 60 * 1000L; // the setup screen checks when it opens, so a new release shows up without pressing anything
    private static final Pattern SHA = Pattern.compile("^[0-9a-fA-F]{64}$");
    private static final Pattern ZERO = Pattern.compile("^0{64}$");

    private UpdateChecker() {}

    private static SharedPreferences p(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    @SuppressWarnings("deprecation")
    static int installedCode(Context c) {
        try {
            PackageInfo pi = c.getPackageManager().getPackageInfo(c.getPackageName(), 0);
            return (int) (android.os.Build.VERSION.SDK_INT >= 28 ? pi.getLongVersionCode() : pi.versionCode);
        } catch (Exception e) { return Integer.MAX_VALUE; }   // unknown: never claim an update
    }

    static String installedName(Context c) {
        try { return c.getPackageManager().getPackageInfo(c.getPackageName(), 0).versionName; } catch (Exception e) { return ""; }
    }

    /** Pure decision, no network: returns null when the manifest offers no usable update, else the fields to keep. */
    static JSONObject evaluate(JSONObject m, int installed) {
        try {
            if (m == null || m.optInt("schema") != 1) return null;
            int code = m.optInt("versionCode", 0);
            if (code <= installed) return null;
            String sha = m.optString("sha256", "");
            if (!SHA.matcher(sha).matches() || ZERO.matcher(sha).matches()) return null;
            String url = m.optString("apkUrl", "");
            if (!url.startsWith("https://mohafzatypro.com/")) return null;
            JSONObject o = new JSONObject();
            o.put("versionCode", code).put("versionName", m.optString("versionName", ""))
                    .put("apkUrl", url).put("sha256", sha.toLowerCase()).put("sizeBytes", m.optLong("sizeBytes", 0))
                    .put("required", m.optInt("minSupportedVersionCode", 0) > installed);
            // notes are keyed by versionCode: {"2": {"ar": "...", "en": "..."}}. The older flat form
            // {"ar": "..."} is still read, so a manifest written before this change keeps working.
            JSONObject n = m.optJSONObject("notes");
            String ar = "", en = "";
            if (n != null) {
                JSONObject byCode = n.optJSONObject(String.valueOf(code));
                if (byCode != null) { ar = byCode.optString("ar", ""); en = byCode.optString("en", ""); }
                if (ar.isEmpty() && en.isEmpty()) { ar = n.optString("ar", ""); en = n.optString("en", ""); }
            }
            o.put("notes", ar.isEmpty() ? en : ar);
            o.put("notesEn", en);
            return o;
        } catch (Exception e) { return null; }
    }

    /** Blocks on the network: call off the UI thread. */
    static void check(Context c, boolean force) { lookup(c, force); }

    /** True only after a usable reply to this request, not after fallback to a stale cached check. */
    static synchronized boolean lookup(Context c, boolean force) {
        SharedPreferences sp = p(c);
        long now = System.currentTimeMillis();
        if (!force && now - sp.getLong("checkedAt", 0) < MIN_GAP_MS) return false;
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(MANIFEST_URL).openConnection();
            h.setConnectTimeout(8000); h.setReadTimeout(10000);
            h.setInstanceFollowRedirects(false);
            h.setUseCaches(false);
            h.setRequestProperty("accept", "application/json");
            if (h.getResponseCode() != 200) { sp.edit().putLong("checkedAt", now).putString("error", "http").apply(); return false; }
            InputStream in = h.getInputStream();
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] b = new byte[4096]; int n, total = 0;
            while ((n = in.read(b)) != -1 && (total += n) < 65536) buf.write(b, 0, n);
            in.close();
            JSONObject manifest;
            try {
                manifest = new JSONObject(buf.toString("UTF-8"));
            } catch (Exception parse) {
                // the site answered but not with a manifest (e.g. an HTML fallback page): a real error, not "no connection"
                sp.edit().putLong("checkedAt", now).putString("error", "badreply").apply();
                return false;
            }
            JSONObject found = evaluate(manifest, installedCode(c));
            sp.edit().putLong("checkedAt", now).remove("error").putString("found", found == null ? "" : found.toString()).apply();
            if (found != null) notifyIfNew(c);
            return true;
        } catch (java.io.IOException e) {
            sp.edit().putLong("checkedAt", now).putString("error", "network").apply();
        } catch (Exception e) {
            sp.edit().putLong("checkedAt", now).putString("error", "network").apply();
        } finally { if (h != null) h.disconnect(); }
        return false;
    }

    static JSONObject statusJson(Context c) {
        JSONObject o = new JSONObject();
        try {
            SharedPreferences sp = p(c);
            o.put("installedName", installedName(c)).put("installedCode", installedCode(c));
            o.put("checkedAt", sp.getLong("checkedAt", 0)).put("error", sp.getString("error", ""));
            String f = sp.getString("found", "");
            JSONObject found = f.isEmpty() ? null : new JSONObject(f);
            // a stored answer is stale once this build catches up (the person installed it)
            if (found != null && found.optInt("versionCode") <= installedCode(c)) found = null;
            if (found != null) { found.remove("apkUrl"); found.remove("sha256"); o.put("found", found); }
            o.put("download", UpdateInstaller.statusJson(c));
        } catch (Exception ignored) { }
        return o;
    }

    /** The stored answer, or null when there is none or this build has caught up with it. */
    static JSONObject found(Context c) {
        try {
            String f = p(c).getString("found", "");
            if (f.isEmpty()) return null;
            JSONObject o = new JSONObject(f);
            if (o.optInt("versionCode") <= installedCode(c)) return null;
            return o;
        } catch (Exception e) { return null; }
    }

    // ---------- Telling the person there is a new version ----------

    private static final String UPD_CHANNEL = "updates";
    private static final int ID_NEW = 70100, ID_READY = 70101;

    private static void ensureChannel(Context c) {
        if (android.os.Build.VERSION.SDK_INT < 26) return;
        android.app.NotificationManager nm =
                (android.app.NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null || nm.getNotificationChannel(UPD_CHANNEL) != null) return;
        android.app.NotificationChannel ch = new android.app.NotificationChannel(UPD_CHANNEL,
                c.getString(R.string.update_channel), android.app.NotificationManager.IMPORTANCE_DEFAULT);
        ch.setDescription(c.getString(R.string.update_channel_desc));
        ch.setLockscreenVisibility(android.app.Notification.VISIBILITY_PUBLIC);
        nm.createNotificationChannel(ch);
    }

    /** One notification per published version, the first time this build sees it. */
    static void notifyIfNew(Context c) {
        try {
            JSONObject f = found(c);
            if (f == null || !CaptureNotice.allowed(c)) return;
            int code = f.optInt("versionCode", 0);
            SharedPreferences sp = p(c);
            if (code <= 0 || sp.getInt("notifiedCode", 0) >= code) return;
            ensureChannel(c);
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            String notes = f.optString("notes", "");
            if (notes.length() > 160) notes = notes.substring(0, 160) + "…";
            android.content.Intent open = new android.content.Intent(c, NotificationAccessActivity.class)
                    .addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK | android.content.Intent.FLAG_ACTIVITY_CLEAR_TOP);
            android.app.PendingIntent tap = android.app.PendingIntent.getActivity(c, ID_NEW, open,
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
            android.app.Notification.Builder b = builder(c)
                    .setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(c.getString(R.string.update_new_title))
                    .setContentText(notes.isEmpty() ? f.optString("versionName", "") : notes)
                    .setStyle(new android.app.Notification.BigTextStyle().bigText(notes))
                    .setContentIntent(tap)
                    .setAutoCancel(true)
                    .setCategory(android.app.Notification.CATEGORY_RECOMMENDATION);
            nm.notify(ID_NEW, b.build());
            sp.edit().putInt("notifiedCode", code).apply();
        } catch (Exception ignored) { }
    }

    /** The verified file is on the phone: tapping installs it, through Android's own installer. */
    static void notifyReady(Context c, int versionCode) {
        try {
            if (!CaptureNotice.allowed(c)) return;
            ensureChannel(c);
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            android.content.Intent install = new android.content.Intent(c, InstallApkReceiver.class);
            android.app.PendingIntent tap = android.app.PendingIntent.getBroadcast(c, ID_READY, install,
                    android.app.PendingIntent.FLAG_UPDATE_CURRENT | android.app.PendingIntent.FLAG_IMMUTABLE);
            android.app.Notification.Builder b = builder(c)
                    .setSmallIcon(R.drawable.ic_stat_wallet)
                    .setContentTitle(c.getString(R.string.update_ready_title))
                    .setContentText(c.getString(R.string.update_ready_text, String.valueOf(versionCode)))
                    .setContentIntent(tap)
                    .setAutoCancel(true)
                    .setCategory(android.app.Notification.CATEGORY_RECOMMENDATION);
            nm.notify(ID_READY, b.build());
        } catch (Exception ignored) { }
    }

    private static android.app.Notification.Builder builder(Context c) {
        return android.os.Build.VERSION.SDK_INT >= 26
                ? new android.app.Notification.Builder(c, UPD_CHANNEL)
                : new android.app.Notification.Builder(c);
    }

    /** The validated link, or null. The page never supplies the URL. */
    static String link(Context c) {
        try {
            String f = p(c).getString("found", "");
            if (f.isEmpty()) return null;
            JSONObject found = new JSONObject(f);
            if (found.optInt("versionCode") <= installedCode(c)) return null;
            String u = found.optString("apkUrl");
            return u.startsWith("https://mohafzatypro.com/") ? u : null;
        } catch (Exception e) { return null; }
    }
}
