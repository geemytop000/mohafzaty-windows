package com.mohafzatypro.app;

import android.content.Context;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.util.HashSet;
import java.util.Iterator;
import java.util.Locale;
import java.util.Set;

/**
 * The verified sender allowlist for the SMS path: a message is parsed only when its sender is a known
 * wallet or bank sender ID. The list ships as assets/connect/trusted-senders.json, the same file the
 * engine tests read, and it grows only from verified real samples.
 */
final class WalletSenders {
    private static Set<String> normalized;
    private static Set<String> raw;

    private WalletSenders() {}

    private static synchronized void load(Context c) {
        if (normalized != null) return;
        normalized = new HashSet<>();
        raw = new HashSet<>();
        try {
            InputStream in = c.getAssets().open("connect/trusted-senders.json");
            ByteArrayOutputStream buf = new ByteArrayOutputStream();
            byte[] chunk = new byte[4096];
            for (int n; (n = in.read(chunk)) != -1;) buf.write(chunk, 0, n);
            in.close();
            JSONObject senders = new JSONObject(buf.toString("UTF-8")).getJSONObject("senders");
            for (Iterator<String> it = senders.keys(); it.hasNext();) {
                JSONArray arr = senders.getJSONArray(it.next());
                for (int i = 0; i < arr.length(); i++) {
                    String s = arr.getString(i);
                    raw.add(s.trim().toLowerCase(Locale.US));
                    String n = normalize(s);
                    if (n.length() >= 2) normalized.add(n);
                }
            }
        } catch (Exception ignored) {
            // No usable list means nothing is accepted: failing closed is the only safe failure here.
        }
    }

    /** Uppercase letters and digits only, so "VF-Cash", "vf cash" and "VFCASH" are one sender. */
    private static String normalize(String s) {
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch >= 'a' && ch <= 'z') out.append((char) (ch - 'a' + 'A'));
            else if ((ch >= 'A' && ch <= 'Z') || (ch >= '0' && ch <= '9')) out.append(ch);
        }
        return out.toString();
    }

    /** True only when the sender is a known wallet or bank ID. Anything else is rejected before parsing. */
    static boolean isWalletSender(Context c, String sender) {
        if (sender == null) return false;
        load(c);
        String n = normalize(sender.trim());
        if (n.length() >= 2 && normalized.contains(n)) return true;
        return raw.contains(sender.trim().toLowerCase(Locale.US));
    }
}
