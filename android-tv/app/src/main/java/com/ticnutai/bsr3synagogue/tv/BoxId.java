package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONObject;

/**
 * Which box this is, for the gabbai with several boxes of the same model (10.12.2026): its serial number
 * (printed under the box, after "SN" - never changes), Android's id for this app on this box (stays
 * until the box is reset), and the box's own name (Settings.Global device_name - "4K Android TV Box" on
 * every MECOOL until it is given one).
 *
 * The serial number is closed to apps since Android 10; it is read once through the box's own command
 * line (LoopbackAdb, where the board's key is allowed - BoxShell) and kept. The box's name follows the
 * screen's name in the admin site: the box beat brings it back (tv_box_beat), and where the command line
 * is open the box is renamed to it - so the box shows that name in its settings, on the remote-access
 * list and on the router.
 */
final class BoxId {
    private static final String TAG = "ShulHubTvBoxId";
    private static final String DEFAULT_NAME = "4K Android TV Box";

    private static volatile boolean asking = false;
    private static volatile long namedAt = 0;

    private BoxId() {}

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
    }

    /** The serial number as kept, or "" when it was not read yet. */
    static String serial(Context c) {
        return prefs(c).getString("box_serial", "");
    }

    /** Android's id for this app on this box (16 hex letters), or "". */
    static String androidId(Context c) {
        try {
            String s = Settings.Secure.getString(c.getContentResolver(), Settings.Secure.ANDROID_ID);
            return s == null ? "" : s;
        } catch (Throwable t) {
            return "";
        }
    }

    /** The box's own name (device_name), or "". */
    static String name(Context c) {
        try {
            String s = Settings.Global.getString(c.getContentResolver(), "device_name");
            return s == null ? "" : s;
        } catch (Throwable t) {
            return "";
        }
    }

    /** Into the box beat's state: sn, aid, dn. */
    static void put(Context c, JSONObject s) throws Exception {
        String sn = serial(c), dn = name(c), aid = androidId(c);
        if (!sn.isEmpty()) s.put("sn", sn);
        if (!aid.isEmpty()) s.put("aid", aid);
        if (!dn.isEmpty()) s.put("dn", dn.length() > 60 ? dn.substring(0, 60) : dn);
    }

    /**
     * After a box beat: reads the serial number once, and gives the box the screen's name, through the
     * box's command line where it is open. On the journal's network thread (blocking is fine there).
     */
    static void afterBeat(Context c, String screenName) {
        if (!BoxShell.enabled(c) || asking) return;
        asking = true;
        try {
            if (serial(c).isEmpty()) {
                String sn = clean(shell(c, "getprop ro.serialno"));
                if (sn.isEmpty() || "unknown".equalsIgnoreCase(sn)) sn = clean(shell(c, "getprop ro.boot.serialno"));
                if (!sn.isEmpty() && !"unknown".equalsIgnoreCase(sn)) {
                    prefs(c).edit().putString("box_serial", sn).apply();
                    BoxJournal.note(c, "info", "box-id", "המספר הסידורי של הקופסה: " + sn, new JSONObject().put("sn", sn), 0);
                }
            }
            String want = screenName == null ? "" : screenName.trim().replaceAll("[\\p{Cntrl}'\"\\\\`$]", "");
            if (want.length() > 40) want = want.substring(0, 40).trim();
            String now = name(c);
            // Renamed at most once an hour, and never to nothing.
            if (!want.isEmpty() && !want.equals(now) && System.currentTimeMillis() - namedAt > 60 * 60_000L) {
                namedAt = System.currentTimeMillis();
                shell(c, "settings put global device_name '" + want + "'; settings put secure bluetooth_name '" + want + "'");
                if (want.equals(name(c))) {
                    BoxJournal.note(c, "info", "box-id", "שם הקופסה שונה ל\"" + want + "\""
                        + (now.isEmpty() || DEFAULT_NAME.equals(now) ? " (עד עכשיו היה לה השם הכללי של הדגם)" : " (קודם: \"" + now + "\")"),
                        new JSONObject().put("from", now).put("to", want), 0);
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "The box's id or name not set: " + t.getMessage());
        } finally {
            asking = false;
        }
    }

    private static String clean(String s) {
        if (s == null) return "";
        int i = s.indexOf("__shul_exit__");
        if (i >= 0) s = s.substring(0, i);
        return s.replaceAll("[^0-9A-Za-z]", "");
    }

    private static String shell(Context c, String cmd) throws Exception {
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            return adb.shell(cmd, 15_000);
        }
    }
}
