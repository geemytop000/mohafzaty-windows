package com.mohafzatypro.app;

import android.content.Context;
import android.content.SharedPreferences;
import com.mohafzatypro.app.store.PendingStore;
import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.regex.Pattern;

/** Read-only projection for the local screen and bounded, non-financial retry diagnostics. */
final class PendingReview {
    private static final String PREF = "connect-pending-outcomes";
    private static final int PAGE = 20, HISTORY = 80;
    private static final Pattern ID = Pattern.compile("^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$");
    private static final Set<String> REASONS = new HashSet<>(java.util.Arrays.asList(
            "network","signin","denied","rejected","membership_unavailable","busy","server","missing",
            "revoked","not_paired","scope_unverified","conflict_retry","connect_disabled"));
    private PendingReview() {}

    static boolean validId(String id) { return id != null && ID.matcher(id).matches(); }
    private static String reason(String s) { return REASONS.contains(s) ? s : "unknown"; }

    private static SharedPreferences prefs(Context c) { return c.getSharedPreferences(PREF, Context.MODE_PRIVATE); }

    static synchronized void record(Context c, String id, String result, long at) {
        if (!validId(id)) return;
        try {
            if ("sent".equals(result)) { prefs(c).edit().remove(id).apply(); return; }
            prefs(c).edit().putString(id, at + ":" + reason(result)).apply();
            java.util.Map<String, ?> map = prefs(c).getAll();
            if (map.size() <= HISTORY) return;
            List<String> ids = new ArrayList<>(map.keySet());
            java.util.Collections.sort(ids, (a,b) -> Long.compare(time(String.valueOf(map.get(a))), time(String.valueOf(map.get(b)))));
            SharedPreferences.Editor changes = prefs(c).edit();
            for (int i=0; i<ids.size()-HISTORY; i++) changes.remove(ids.get(i));
            changes.apply();
        } catch (Exception ignored) { /* Diagnostics may never block the actual queue. */ }
    }

    private static long time(String value) {
        try { return Long.parseLong(value.substring(0, value.indexOf(':'))); }
        catch (Exception e) { return 0; }
    }

    /** The entry must belong to the binding currently displayed. No fallback across bindings. */
    static JSONObject find(List<String> pending, String binding, String id) {
        if (binding == null || binding.isEmpty() || !validId(id)) return null;
        for (String text : pending) {
            try {
                JSONObject o = new JSONObject(text);
                if (id.equals(o.optString("id")) && binding.equals(o.optString("binding"))) return o;
            } catch (Exception ignored) { }
        }
        return null;
    }

    private static String kind(JSONObject s) {
        if (s == null) return "unknown";
        String k = s.optString("kind");
        switch (k) {
            case "deposit": case "withdraw": case "cash_in": case "cash_out":
            case "send": case "receive": case "transfer": case "bill": return k;
            default:
                if ("in".equals(s.optString("direction"))) return "incoming";
                if ("out".equals(s.optString("direction"))) return "outgoing";
                return "unknown";
        }
    }

    static JSONObject snapshot(Context c, int requested, boolean busy) {
        JSONObject data = new JSONObject();
        JSONArray list = new JSONArray();
        try {
            String binding = CaptureState.binding(c);
            boolean scoped = !binding.isEmpty() && CaptureState.configured(c)
                    && !"revoked".equals(CaptureState.pairState(c));
            data.put("rows",list).put("ready",scoped).put("busy",busy);
            if (!scoped) return data;
            int count = 0;
            List<JSONObject> all = new ArrayList<>();
            for (String item : PendingStore.list(c)) {
                try {
                    JSONObject o = new JSONObject(item);
                    if (binding.equals(o.optString("binding")) && validId(o.optString("id"))) all.add(o);
                } catch (Exception ignored) { }
            }
            // Clear the view if the user changed the linked ledger while reading the queue.
            if (!binding.equals(CaptureState.binding(c)) || "revoked".equals(CaptureState.pairState(c))) {
                return data.put("ready",false);
            }
            int offset = Math.max(0, Math.min(requested, Math.max(0, ((all.size()-1)/PAGE)*PAGE)));
            for (int j=offset; j<all.size() && count<PAGE; j++,count++) {
                JSONObject item = all.get(j);
                String id = item.getString("id"), memo = prefs(c).getString(id,"");
                long attempt = time(memo);
                JSONObject row = new JSONObject().put("id",id).put("queuedAt",item.optLong("at",0))
                        .put("kind",kind(item.optJSONObject("summary"))).put("attemptAt",attempt);
                if (attempt > 0) row.put("reason",reason(memo.substring(memo.indexOf(':')+1)));
                list.put(row);
            }
            data.put("offset",offset).put("step",PAGE).put("total",all.size());
        } catch (Exception ignored) { }
        return data;
    }
}
