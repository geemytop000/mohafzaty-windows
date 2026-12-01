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
 * Update check for the direct-APK app. It reads https://mohafzatypro.com/app/latest.json and tells the screen when a
 * newer build is published. It never downloads or installs anything: the person taps the button, the browser
 * downloads the file from the site, and Android itself installs it only if it is signed with the same key.
 *
 * A manifest counts only when: schema is 1, versionCode is above the installed one, sha256 is 64 hex characters and
 * not all zeros (all zeros is the "nothing published yet" placeholder), and the APK link is https on mohafzatypro.com.
 * Anything else means "no update". A failed check says nothing and keeps the last answer.
 */
final class UpdateChecker {
    static final String MANIFEST_URL = "https://mohafzatypro.com/app/latest.json";
    private static final String PREFS = "connect-update";
    private static final long MIN_GAP_MS = 6 * 3600 * 1000L;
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
            JSONObject n = m.optJSONObject("notes");
            o.put("notes", n == null ? "" : n.optString("ar", ""));
            return o;
        } catch (Exception e) { return null; }
    }

    /** Blocks on the network: call off the UI thread. Skips when checked in the last few hours unless forced. */
    static void check(Context c, boolean force) {
        SharedPreferences sp = p(c);
        long now = System.currentTimeMillis();
        if (!force && now - sp.getLong("checkedAt", 0) < MIN_GAP_MS) return;
        HttpURLConnection h = null;
        try {
            h = (HttpURLConnection) new URL(MANIFEST_URL).openConnection();
            h.setConnectTimeout(8000); h.setReadTimeout(10000);
            h.setRequestProperty("accept", "application/json");
            if (h.getResponseCode() != 200) { sp.edit().putLong("checkedAt", now).putString("error", "http").apply(); return; }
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
                return;
            }
            JSONObject found = evaluate(manifest, installedCode(c));
            sp.edit().putLong("checkedAt", now).remove("error").putString("found", found == null ? "" : found.toString()).apply();
        } catch (java.io.IOException e) {
            sp.edit().putLong("checkedAt", now).putString("error", "network").apply();
        } catch (Exception e) {
            sp.edit().putLong("checkedAt", now).putString("error", "network").apply();
        } finally { if (h != null) h.disconnect(); }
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
        } catch (Exception ignored) { }
        return o;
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
