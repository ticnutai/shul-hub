package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The synagogue's Wi-Fi, kept on the box, put back by the box itself (13.12.2026, the user: "everything
 * automatic - you put it, not me"). The Xiaomi of נתיב מאיר lost its saved network on 10.12 and nothing could
 * reach it again; with this, nothing has to.
 *
 * The admin keeps the network's name and password once in the admin site (tv_set_wifi); every beat of the
 * box brings them (tv_box_beat → "wifi"), and a copy is kept here, in the app's own storage. Then:
 *  - without the internet for two minutes, and not connected to one of these networks, the box is connected
 *    to them, one each try, every five minutes while it lasts;
 *  - with the internet, once an hour, a kept network missing from the box's saved networks is saved again
 *    (without moving the box off the network it is on), so a cable box still has its Wi-Fi to fall back on.
 * Through the box's own command line (an app may not add a network itself since Android 10). The password
 * never goes into the journal.
 */
final class NetRescue {

    private static final String TAG = "ShulHubTvNetRescue";
    private static final long OFFLINE_BEFORE_MS = 120_000L;
    private static final long AGAIN_EVERY_MS = 5 * 60_000L;
    private static final long ONLINE_CHECK_MS = 60 * 60_000L;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static volatile long offlineSince = 0;
    private static volatile long triedAt = 0;
    private static volatile long onlineCheckedAt = 0;
    private static volatile int nextIndex = 0;
    /** Said once per outage: the first try and the first success or failure, not every five minutes. */
    private static volatile boolean saidTry = false;
    private static volatile boolean saidConnectedNoInternet = false;

    private NetRescue() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences("net_rescue", Context.MODE_PRIVATE);
    }

    /** From the box beat's answer: the networks kept for this synagogue (absent - an older server: nothing changes). */
    static void store(Context context, JSONObject answer) {
        if (answer == null || !answer.has("wifi")) return;
        JSONArray list = answer.optJSONArray("wifi");
        JSONArray clean = new JSONArray();
        if (list != null) {
            for (int i = 0; i < list.length() && i < 5; i++) {
                JSONObject w = list.optJSONObject(i);
                if (w == null) continue;
                String ssid = w.optString("ssid", "").trim();
                if (ssid.isEmpty()) continue;
                try {
                    clean.put(new JSONObject().put("ssid", ssid).put("password", w.optString("password", "")));
                } catch (Exception ignored) { /* left out */ }
            }
        }
        Context c = context.getApplicationContext();
        String now = clean.toString();
        String was = prefs(c).getString("list", "[]");
        if (now.equals(was)) return;
        prefs(c).edit().putString("list", now).apply();
        // Said by names only (never the password), and only when the list changed.
        StringBuilder names = new StringBuilder();
        for (int i = 0; i < clean.length(); i++) {
            if (names.length() > 0) names.append(", ");
            names.append('"').append(clean.optJSONObject(i).optString("ssid")).append('"');
        }
        BoxJournal.note(c, "info", "box-wifi-kept", clean.length() == 0
            ? "אין יותר רשת אלחוטית שמורה לגיבוי בקופסה"
            : "הקופסה שמרה אצלה לגיבוי את הרשת האלחוטית של בית הכנסת: " + names);
        onlineCheckedAt = 0;
    }

    static JSONArray kept(Context c) {
        try {
            return new JSONArray(prefs(c).getString("list", "[]"));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    /** From the guard's tick. */
    static void tick(Context context) {
        final Context c = context.getApplicationContext();
        if (Build.VERSION.SDK_INT < 30) return;
        final JSONArray list = kept(c);
        if (list.length() == 0) return;
        long now = SystemClock.elapsedRealtime();
        if (OfflineStore.online(c)) {
            if (offlineSince != 0) {
                offlineSince = 0;
                triedAt = 0;
                saidTry = false;
                saidConnectedNoInternet = false;
            }
            if (onlineCheckedAt != 0 && now - onlineCheckedAt < ONLINE_CHECK_MS) return;
            onlineCheckedAt = now;
            worker.execute(() -> keepSaved(c, list));
            return;
        }
        if (offlineSince == 0) {
            offlineSince = now;
            return;
        }
        if (now - offlineSince < OFFLINE_BEFORE_MS) return;
        if (triedAt != 0 && now - triedAt < AGAIN_EVERY_MS) return;
        triedAt = now;
        final long since = offlineSince;
        worker.execute(() -> rescue(c, list, since));
    }

    /** Online: a kept network missing from the box's saved networks is saved again, without leaving the current one. */
    private static void keepSaved(Context c, JSONArray list) {
        if (Build.VERSION.SDK_INT < 31) return;
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            String saved = adb.shell("cmd wifi list-networks 2>/dev/null", 10_000);
            for (int i = 0; i < list.length(); i++) {
                JSONObject w = list.optJSONObject(i);
                String ssid = w.optString("ssid");
                if (isSaved(saved, ssid)) continue;
                String out = adb.shell("cmd wifi add-network " + UsbWifi.quoted(ssid) + " " + how(w.optString("password")) + " 2>&1 | head -2", 15_000);
                BoxJournal.note(c, "info", "box-wifi-kept", "הרשת \"" + ssid + "\" חסרה ברשתות השמורות של הקופסה, והאפליקציה שמרה אותה שוב",
                    JournalStore.jsonOf("answer", out.trim()), 0);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Could not check the saved networks: " + t.getMessage());
        }
    }

    /** Offline: connected to a kept network unless already on one (then the trouble is the internet beyond it). */
    private static void rescue(Context c, JSONArray list, long since) {
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            String status = adb.shell("svc wifi enable; sleep 2; cmd wifi status 2>/dev/null | grep -m1 'connected to'", 15_000);
            for (int i = 0; i < list.length(); i++) {
                String ssid = list.optJSONObject(i).optString("ssid");
                if (status.contains("connected to \"" + ssid + "\"")) {
                    if (!saidConnectedNoInternet) {
                        saidConnectedNoInternet = true;
                        BoxJournal.note(c, "warn", "box-wifi-rescue", "אין אינטרנט כבר " + JournalStore.span(SystemClock.elapsedRealtime() - since)
                            + ", אבל הקופסה מחוברת לרשת \"" + ssid + "\": הבעיה כנראה באינטרנט של בית הכנסת, לא בקופסה");
                    }
                    return;
                }
            }
            int k = nextIndex % list.length();
            nextIndex = k + 1;
            JSONObject w = list.optJSONObject(k);
            String ssid = w.optString("ssid");
            String password = w.optString("password");
            if (!password.isEmpty() && password.length() < 8) return;
            if (!saidTry) {
                saidTry = true;
                BoxJournal.note(c, "warn", "box-wifi-rescue", "אין אינטרנט כבר " + JournalStore.span(SystemClock.elapsedRealtime() - since)
                    + " והקופסה לא מחוברת לרשת של בית הכנסת: האפליקציה מחברת אותה לרשת \"" + ssid + "\"");
            }
            String out = adb.shell("cmd wifi connect-network " + UsbWifi.quoted(ssid) + " " + how(password) + " 2>&1 | head -2", 20_000);
            boolean connected = false;
            for (int i = 0; i < 10 && !connected; i++) {
                Thread.sleep(3_000L);
                connected = adb.shell("cmd wifi status 2>/dev/null | grep -m1 'connected to'", 10_000).contains("connected to \"" + ssid + "\"");
            }
            JSONObject d = JournalStore.jsonOf("ssid", ssid);
            try {
                d.put("answer", out.trim());
            } catch (Exception ignored) { /* the message is enough */ }
            BoxJournal.note(c, connected ? "info" : "warn", "box-wifi-rescue", connected
                ? "האפליקציה חיברה את הקופסה בחזרה לרשת \"" + ssid + "\""
                : "האפליקציה ניסתה לחבר את הקופסה לרשת \"" + ssid + "\" ולא הצליחה (תנסה שוב בעוד 5 דקות)", d, 0);
        } catch (Throwable t) {
            Log.w(TAG, "Could not put the Wi-Fi back: " + t.getMessage());
        }
    }

    private static String how(String password) {
        return password.isEmpty() ? "open" : "wpa2 " + UsbWifi.quoted(password);
    }

    /** Whether a network of this name is among the box's saved ones (`cmd wifi list-networks`: id, name, security). */
    static boolean isSaved(String listNetworks, String ssid) {
        for (String line : listNetworks.split("\n")) {
            String l = line.trim();
            if (l.isEmpty() || l.startsWith("Network Id")) continue;
            String rest = l.replaceFirst("^[0-9]+\\s+", "");
            if (rest.equals(ssid) || rest.startsWith(ssid + " ") || rest.startsWith(ssid + "\t")) return true;
        }
        return false;
    }
}
