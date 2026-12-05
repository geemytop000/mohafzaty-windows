package com.mohafzatypro.app;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

import androidx.core.content.FileProvider;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/**
 * In-app update: download the published APK, verify it against the sha256 in latest.json, then hand it to
 * Android's own installer. Nothing is installed by this class.
 *
 * Two checks stand between a download and the installer: the sha256 must match the manifest (a file that does
 * not match is deleted, not installed), and Android itself refuses any APK not signed with the same key as the
 * installed app. The URL is never taken from a page: it comes from the validated manifest entry, https on
 * mohafzatypro.com only.
 */
final class UpdateInstaller {
    private static final String PREFS = "connect-update-dl";
    private static final String STATE = "state", PROGRESS = "progress", CODE = "versionCode", MESSAGE = "message", DIGEST = "sha256";
    private static final long MAX_BYTES = 200L * 1024 * 1024;
    private static final String DIR = "update";
    private static final String NAME = "app.apk";
    private static volatile boolean running;
    private static volatile String noticeState = "";
    private static long lastNoticeCheck;
    private static final String NOTICE_ATTEMPT = "noticeAttemptVersion";

    private UpdateInstaller() {}

    private static SharedPreferences p(Context c) { return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE); }

    private static File target(Context c) { return new File(new File(c.getCacheDir(), DIR), NAME); }

    private static boolean sameRelease(SharedPreferences sp, JSONObject update) {
        return update != null && UpdateDownloadIdentity.matches(
                sp.getInt(CODE, 0), sp.getString(DIGEST, ""),
                update.optInt("versionCode", 0), update.optString("sha256", ""));
    }

    /** {state: ""|downloading|ready|error, progress, versionCode, message, busy}. */
    static JSONObject statusJson(Context c) {
        JSONObject o = new JSONObject();
        try {
            SharedPreferences sp = p(c);
            String state = sp.getString(STATE, "");
            // A previously downloaded installer can survive an in-place upgrade.
            // Do not describe it as ready for a different release.
            boolean current = sameRelease(sp, UpdateChecker.found(c));
            boolean showDownload = (running && "downloading".equals(state)) || current;
            o.put("state", showDownload ? state : "");
            o.put("progress", showDownload ? sp.getInt(PROGRESS, 0) : 0);
            o.put("versionCode", showDownload ? sp.getInt(CODE, 0) : 0);
            o.put("message", showDownload ? sp.getString(MESSAGE, "") : "");
            o.put("busy", running);
            o.put("noticeState", noticeState);
        } catch (Exception ignored) { }
        return o;
    }

    /** Starts the download of the published build. Safe to call twice: the second call does nothing. */
    static synchronized void start(final Context context) {
        if (running || "checking".equals(noticeState)) return;
        noticeState = "";
        final Context app = context.getApplicationContext();
        startVerified(app, UpdateChecker.found(app));
    }

    /** The notice link opens the foreground card, but can never launch the installer. */
    static synchronized void requestFromNotice(Context context, int expected) {
        final Context app = context.getApplicationContext();
        long now = android.os.SystemClock.elapsedRealtime();
        if (expected <= UpdateChecker.installedCode(app) || running || "checking".equals(noticeState)
                || expected <= p(app).getInt(NOTICE_ATTEMPT,0)
                || (lastNoticeCheck != 0 && now - lastNoticeCheck < 15000)) return;
        lastNoticeCheck = now;
        noticeState = "checking";
        new Thread(() -> {
            boolean fetched = UpdateChecker.lookup(app, true);
            synchronized (UpdateInstaller.class) {
                JSONObject f = fetched ? UpdateChecker.found(app) : null;
                if (!fetched) { noticeState = "check_failed"; return; }
                if (!validNoticeRelease(f, expected)) { noticeState = "refresh"; return; }
                SharedPreferences sp = p(app);
                if ("ready".equals(sp.getString(STATE,"")) && sameRelease(sp,f) && target(app).isFile()) {
                    noticeState = "";
                    return; // Reuse the existing verified download; leave install to the person.
                }
                if (!sp.edit().putInt(NOTICE_ATTEMPT, expected).commit()) {
                    noticeState = "check_failed";
                    return;
                }
                startVerified(app, f);
                noticeState = "";
            }
        }, "connect-update-notice").start();
    }

    private static boolean validNoticeRelease(JSONObject f, int expected) {
        if (f == null || f.optInt("versionCode") != expected) return false;
        String name = f.optString("versionName");
        long size = f.optLong("sizeBytes");
        return name.matches("[0-9][0-9A-Za-z.+-]{0,31}") && size > 0 && size <= MAX_BYTES
                && ("https://mohafzatypro.com/app/mohafzaty-pro-" + name + ".apk").equals(f.optString("apkUrl"));
    }

    private static void startVerified(final Context app, final JSONObject f) {
        if (running || f == null) return;
        final String url = f.optString("apkUrl", "");
        final String sha = f.optString("sha256", "").toLowerCase();
        final int code = f.optInt("versionCode", 0);
        if (!url.startsWith("https://mohafzatypro.com/") || sha.length() != 64 || code <= 0) return;
        running = true;
        p(app).edit().putString(STATE, "downloading").putInt(PROGRESS, 0)
                .putInt(CODE, code).putString(DIGEST, sha).putString(MESSAGE, "").apply();
        new Thread(() -> {
            HttpURLConnection conn = null;
            File out = target(app);
            try {
                File dir = out.getParentFile();
                if (dir != null && !dir.exists()) dir.mkdirs();
                if (out.exists()) out.delete();
                conn = (HttpURLConnection) new URL(url).openConnection();
                conn.setInstanceFollowRedirects(false);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(20000);
                conn.setRequestProperty("accept", "application/vnd.android.package-archive");
                if (conn.getResponseCode() != 200) { fail(app, "http"); return; }
                long total = conn.getContentLengthLong();
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                long read = 0, lastMark = 0;
                try (InputStream in = conn.getInputStream(); FileOutputStream os = new FileOutputStream(out)) {
                    byte[] buf = new byte[16384];
                    for (int n; (n = in.read(buf)) != -1; ) {
                        os.write(buf, 0, n);
                        md.update(buf, 0, n);
                        read += n;
                        if (read > MAX_BYTES) { out.delete(); fail(app, "too_large"); return; }
                        long now = System.currentTimeMillis();
                        if (now - lastMark > 250) {
                            lastMark = now;
                            p(app).edit().putInt(PROGRESS, total > 0 ? (int) Math.min(99, read * 100 / total) : 0).apply();
                        }
                    }
                }
                if (!hex(md.digest()).equals(sha)) {
                    // the file is not the published one: it never reaches the installer
                    out.delete();
                    fail(app, "hash");
                    return;
                }
                p(app).edit().putString(STATE, "ready").putInt(PROGRESS, 100).apply();
                UpdateChecker.notifyReady(app, code);
            } catch (Exception e) {
                if (out.exists()) out.delete();
                fail(app, "network");
            } finally {
                if (conn != null) conn.disconnect();
                running = false;
            }
        }, "connect-update").start();
    }

    /**
     * Hands the verified file to Android's installer. Returns false when nothing is ready, when the hash no
     * longer matches, or when the person still has to allow installs from this app (that screen is opened).
     */
    static synchronized boolean launch(Context c) {
        try {
            SharedPreferences sp = p(c);
            if (running || !"ready".equals(sp.getString(STATE, ""))) return false;
            File apk = target(c);
            JSONObject f = UpdateChecker.found(c);
            if (!sameRelease(sp, f) || !apk.exists()) {
                // A different release (or a cleared Android cache) needs a fresh download,
                // not a false integrity alarm for the new APK.
                if (apk.exists()) apk.delete();
                sp.edit().remove(STATE).remove(CODE).remove(DIGEST).remove(MESSAGE).remove(PROGRESS).apply();
                return false;
            }
            String sha = f.optString("sha256", "").toLowerCase(java.util.Locale.ROOT);
            // verified again at the hand-off: a file changed on disk after the download is not installed
            if (!sha.equals(hashFile(apk))) {
                apk.delete();
                p(c).edit().putString(STATE, "error").putString(MESSAGE, "hash").apply();
                return false;
            }
            if (Build.VERSION.SDK_INT >= 26 && !c.getPackageManager().canRequestPackageInstalls()) {
                Intent s = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + c.getPackageName()));
                s.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                c.startActivity(s);
                return false;   // one switch in that screen, then the person taps install again
            }
            if (!sameRelease(sp, UpdateChecker.found(c))) return false;
            Uri uri = FileProvider.getUriForFile(c, c.getPackageName() + ".files", apk);
            Intent i = new Intent(Intent.ACTION_VIEW)
                    .setDataAndType(uri, "application/vnd.android.package-archive")
                    .addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            c.startActivity(i);
            return true;
        } catch (Exception e) {
            return false;
        }
    }

    private static void fail(Context c, String message) {
        p(c).edit().putString(STATE, "error").putString(MESSAGE, message).putInt(PROGRESS, 0).apply();
    }

    private static String hashFile(File f) {
        try (InputStream in = new java.io.FileInputStream(f)) {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] buf = new byte[16384];
            for (int n; (n = in.read(buf)) != -1; ) md.update(buf, 0, n);
            return hex(md.digest());
        } catch (Exception e) {
            return "";
        }
    }

    private static String hex(byte[] d) {
        StringBuilder sb = new StringBuilder();
        for (byte b : d) sb.append(String.format("%02x", b));
        return sb.toString();
    }
}
