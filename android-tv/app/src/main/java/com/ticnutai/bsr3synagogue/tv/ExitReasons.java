package com.ticnutai.bsr3synagogue.tv;

import android.app.ActivityManager;
import android.app.ApplicationExitInfo;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;

/**
 * Why the app's process ended, in Android's own words (Android 11+), said at the next start.
 *
 * A board that went dark because Android ran out of memory, because the app crashed, because it stopped
 * answering, or because somebody pressed "force stop" in the settings looks the same from the hall and
 * from the server. Android keeps a short record of each exit of the app's processes; the next start reads
 * the ones it has not read yet and writes each as a line at the moment it happened, with how the box stood
 * at that moment (the app leaves a short summary with Android every minute: setProcessStateSummary).
 *
 * A crash is also written down by the app itself as it happens (BoardApp: last-crash.json, with where in
 * the code), and joined here to Android's record of the same exit.
 */
final class ExitReasons {

    private static final String TAG = "ShulHubTvExit";
    private static final long FIRST_RUN_BACK_MS = 7L * 24 * 60 * 60_000L;
    private static final int MAX_LINES = 10;

    private static volatile String lastSummary = "";
    private static volatile long summaryAt = 0;

    private ExitReasons() {}

    /**
     * On `io`, at the process's start: the exits not seen yet, oldest first, each a line. Returns when the
     * app's main process last ended (0 when not known), for the gap line (BoxStamp).
     */
    static long scan(Context c) throws Exception {
        SharedPreferences prefs = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
        JSONObject crash = readCrash(c);
        boolean crashSaid = false;
        long newestMain = 0;
        if (Build.VERSION.SDK_INT >= 30) {
            ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
            List<ApplicationExitInfo> all = am == null ? null : am.getHistoricalProcessExitReasons(null, 0, 16);
            long seen = prefs.getLong("exit_seen_ts", -1);
            long floor = seen >= 0 ? seen : System.currentTimeMillis() - FIRST_RUN_BACK_MS;
            List<ApplicationExitInfo> fresh = new ArrayList<>();
            long newest = seen;
            if (all != null) {
                for (ApplicationExitInfo x : all) {
                    if (x.getTimestamp() > floor) fresh.add(x);
                    newest = Math.max(newest, x.getTimestamp());
                    if (c.getPackageName().equals(x.getProcessName())) newestMain = Math.max(newestMain, x.getTimestamp());
                }
            }
            Collections.sort(fresh, (a, b) -> Long.compare(a.getTimestamp(), b.getTimestamp()));
            if (fresh.size() > MAX_LINES) fresh = fresh.subList(fresh.size() - MAX_LINES, fresh.size());
            for (ApplicationExitInfo x : fresh) {
                boolean joined = false;
                if (crash != null && !crashSaid && x.getReason() == ApplicationExitInfo.REASON_CRASH
                    && Math.abs(crash.optLong("at") - x.getTimestamp()) <= 10_000L) {
                    joined = true;
                    crashSaid = true;
                }
                say(c, prefs, x, joined ? crash : null);
            }
            if (newest > seen) prefs.edit().putLong("exit_seen_ts", newest).apply();
        }
        if (crash != null && !crashSaid) sayCrash(c, prefs, crash, null);
        if (crash != null) //noinspection ResultOfMethodCallIgnored
            new File(c.getFilesDir(), BoardApp.CRASH_FILE).delete();
        return newestMain;
    }

    private static JSONObject readCrash(Context c) {
        try {
            File f = new File(c.getFilesDir(), BoardApp.CRASH_FILE);
            return f.exists() ? new JSONObject(JournalStore.read(f)) : null;
        } catch (Throwable t) {
            return null;
        }
    }

    /** Android's reason, as a gabbai would say it (the raw word stays in the details). */
    static String reasonHe(int reason, int status) {
        switch (reason) {
            case ApplicationExitInfo.REASON_LOW_MEMORY: return "נגמר הזיכרון בקופסה והמערכת סגרה את האפליקציה";
            case ApplicationExitInfo.REASON_SIGNALED:
                return status == 9 ? "המערכת הרגה את האפליקציה בכוח (כנראה מחסור בזיכרון)" : "המערכת סגרה את האפליקציה";
            case ApplicationExitInfo.REASON_CRASH: return "האפליקציה קרסה בגלל שגיאה בתוכנה";
            case ApplicationExitInfo.REASON_CRASH_NATIVE: return "האפליקציה קרסה בגלל שגיאה בתוכנה, ברכיב פנימי";
            case ApplicationExitInfo.REASON_ANR: return "האפליקציה נתקעה ולא הגיבה, והמערכת סגרה אותה";
            case ApplicationExitInfo.REASON_USER_REQUESTED:
                return "מישהו עצר את האפליקציה בכוח (מההגדרות או בפקודה), וזה מבטל גם את השעונים שמחזירים אותה";
            case ApplicationExitInfo.REASON_FREEZER: return "המערכת הקפיאה את האפליקציה ואחר כך סגרה אותה";
            case ApplicationExitInfo.REASON_PACKAGE_UPDATED: return "האפליקציה עודכנה";
            case ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE: return "האפליקציה או חלק ממנה כובו בהגדרות";
            case ApplicationExitInfo.REASON_DEPENDENCY_DIED:
                return "רכיב שהאפליקציה תלויה בו נסגר (למשל רכיב הדפדפן של המערכת התעדכן)";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: return "המערכת סגרה את האפליקציה כי השתמשה ביותר מדי משאבים";
            case ApplicationExitInfo.REASON_EXIT_SELF: return "האפליקציה נסגרה מעצמה";
            default: return "המערכת סגרה את האפליקציה";
        }
    }

    /**
     * The same for another process of the app (the browser part that draws the board): the app's words above
     * would say "the system closed the app" about a part whose app went on running.
     */
    static String partReasonHe(int reason, int status) {
        switch (reason) {
            case ApplicationExitInfo.REASON_LOW_MEMORY: return "נגמר הזיכרון בקופסה";
            case ApplicationExitInfo.REASON_SIGNALED:
                return status == 9 ? "המערכת הרגה אותו בכוח (כנראה מחסור בזיכרון)" : "המערכת סגרה אותו";
            case ApplicationExitInfo.REASON_CRASH:
            case ApplicationExitInfo.REASON_CRASH_NATIVE: return "הוא קרס";
            case ApplicationExitInfo.REASON_ANR: return "הוא נתקע ולא הגיב";
            default: return "המערכת סגרה אותו";
        }
    }

    private static String reasonRaw(int reason) {
        switch (reason) {
            case ApplicationExitInfo.REASON_EXIT_SELF: return "EXIT_SELF";
            case ApplicationExitInfo.REASON_SIGNALED: return "SIGNALED";
            case ApplicationExitInfo.REASON_LOW_MEMORY: return "LOW_MEMORY";
            case ApplicationExitInfo.REASON_CRASH: return "CRASH";
            case ApplicationExitInfo.REASON_CRASH_NATIVE: return "CRASH_NATIVE";
            case ApplicationExitInfo.REASON_ANR: return "ANR";
            case ApplicationExitInfo.REASON_INITIALIZATION_FAILURE: return "INITIALIZATION_FAILURE";
            case ApplicationExitInfo.REASON_PERMISSION_CHANGE: return "PERMISSION_CHANGE";
            case ApplicationExitInfo.REASON_EXCESSIVE_RESOURCE_USAGE: return "EXCESSIVE_RESOURCE_USAGE";
            case ApplicationExitInfo.REASON_USER_REQUESTED: return "USER_REQUESTED";
            case ApplicationExitInfo.REASON_USER_STOPPED: return "USER_STOPPED";
            case ApplicationExitInfo.REASON_DEPENDENCY_DIED: return "DEPENDENCY_DIED";
            case ApplicationExitInfo.REASON_FREEZER: return "FREEZER";
            case ApplicationExitInfo.REASON_PACKAGE_STATE_CHANGE: return "PACKAGE_STATE_CHANGE";
            case ApplicationExitInfo.REASON_PACKAGE_UPDATED: return "PACKAGE_UPDATED";
            default: return "OTHER_" + reason;
        }
    }

    private static void say(Context c, SharedPreferences prefs, ApplicationExitInfo x, JSONObject crash) throws Exception {
        if (crash != null) {
            sayCrash(c, prefs, crash, x);
            return;
        }
        int reason = x.getReason();
        boolean main = c.getPackageName().equals(x.getProcessName());
        String he = main ? reasonHe(reason, x.getStatus()) : partReasonHe(reason, x.getStatus());
        String state = stateHe(x.getProcessStateSummary());
        boolean serious = reason == ApplicationExitInfo.REASON_CRASH || reason == ApplicationExitInfo.REASON_CRASH_NATIVE
            || reason == ApplicationExitInfo.REASON_ANR || reason == ApplicationExitInfo.REASON_LOW_MEMORY
            || (reason == ApplicationExitInfo.REASON_SIGNALED && x.getStatus() == 9);
        String msg;
        String level;
        if (main) {
            msg = he + " (ב-" + JournalStore.hhmm(x.getTimestamp()) + ")" + (state.isEmpty() ? "" : ". " + state);
            level = reason == ApplicationExitInfo.REASON_CRASH || reason == ApplicationExitInfo.REASON_CRASH_NATIVE
                || reason == ApplicationExitInfo.REASON_ANR ? "error"
                : reason == ApplicationExitInfo.REASON_PACKAGE_UPDATED || reason == ApplicationExitInfo.REASON_EXIT_SELF ? "info" : "warn";
        } else {
            // Another process of the app - in practice the browser part that draws the board, which ends with the
            // app (seen on the emulator after every update and crash): said plainly, as a cause only when it is one.
            msg = "רכיב הדפדפן שמציג את הלוח נסגר" + (serious ? ": " + he : "") + " (ב-" + JournalStore.hhmm(x.getTimestamp()) + ")";
            level = serious ? "warn" : "info";
        }
        // `main`: the app itself, or only a part of it (the admin's outage column says which).
        BoxJournal.noteAt(c, level, "box-exit", msg, details(x).put("reasonHe", he).put("main", main), JournalStore.PIN, x.getTimestamp());
    }

    private static JSONObject details(ApplicationExitInfo x) throws Exception {
        String desc = x.getDescription() == null ? "" : x.getDescription();
        if (desc.length() > 300) desc = desc.substring(0, 300);
        byte[] summary = x.getProcessStateSummary();
        return new JSONObject()
            .put("reason", reasonRaw(x.getReason())).put("status", x.getStatus()).put("importance", x.getImportance())
            .put("pss", x.getPss()).put("rss", x.getRss()).put("processName", x.getProcessName()).put("description", desc)
            .put("summary", summary == null ? "" : new String(summary, StandardCharsets.UTF_8))
            .put("exitAt", JournalStore.iso(x.getTimestamp()));
    }

    /** The crash as the app wrote it down, joined to Android's record where there is one. */
    private static void sayCrash(Context c, SharedPreferences prefs, JSONObject crash, ApplicationExitInfo x) throws Exception {
        long at = x != null ? x.getTimestamp() : crash.optLong("at");
        JSONArray frames = crash.optJSONArray("frames");
        String top = frames != null && frames.length() > 0 ? frames.optString(0) : "";
        String sig = crash.optString("cls") + "@" + top;
        int n = sig.equals(prefs.getString("crash_sig", "")) ? prefs.getInt("crash_n", 1) + 1 : 1;
        prefs.edit().putString("crash_sig", sig).putInt("crash_n", n).apply();
        long upAgain = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - BoardApp.procStartEl);
        JSONObject d = x != null ? details(x) : new JSONObject();
        d.put("crash", crash).put("repeat", n).put("reasonHe", "האפליקציה קרסה בגלל שגיאה בתוכנה").put("main", true);
        String state = x != null ? stateHe(x.getProcessStateSummary()) : "";
        BoxJournal.noteAt(c, "error", "box-exit", "האפליקציה קרסה ב-" + JournalStore.hhmm(at) + " בגלל שגיאה בתוכנה; הפרטים נשמרו ביומן. היא עלתה שוב ב-"
            + JournalStore.hhmm(upAgain) + (n > 1 ? " (אותה שגיאה בפעם ה-" + n + ")" : "") + (state.isEmpty() ? "" : ". " + state),
            d, JournalStore.PIN, at);
    }

    /* ------------------------------------------------- state at the moment -- */

    /**
     * From the guard's tick: how the box stands, left with Android so that the record of the app's exit
     * carries it ("f1 i0 nE v1 b0 m180 g0"). Only when it changed, at most once a minute (Android may
     * refuse it when asked too often).
     */
    static void summary(Context c, String s) {
        if (Build.VERSION.SDK_INT < 30 || s == null || s.equals(lastSummary)) return;
        long now = SystemClock.elapsedRealtime();
        if (summaryAt != 0 && now - summaryAt < 60_000L) return;
        summaryAt = now;
        try {
            ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
            byte[] bytes = s.getBytes(StandardCharsets.UTF_8);
            if (am != null && bytes.length <= 128) {
                am.setProcessStateSummary(bytes);
                lastSummary = s;
            }
        } catch (Throwable t) {
            Log.w(TAG, "State summary refused: " + t.getMessage());
        }
    }

    /** "f1 i0 nE v1 b0 m180 g0" in words: "באותו רגע: הלוח היה על המסך, המסך כבוי, היה אינטרנט, ...". */
    static String stateHe(byte[] summary) {
        if (summary == null || summary.length == 0) return "";
        String s = new String(summary, StandardCharsets.UTF_8);
        List<String> parts = new ArrayList<>();
        boolean blocked = false, none = false, valid = false, validKnown = false;
        for (String t : s.trim().split("\\s+")) {
            if (t.length() < 2) continue;
            String v = t.substring(1);
            switch (t.charAt(0)) {
                case 'f': parts.add("1".equals(v) ? "הלוח היה על המסך" : "הלוח לא היה על המסך"); break;
                case 'i': parts.add("1".equals(v) ? "המסך דלוק" : "המסך כבוי"); break;
                case 'n': none = "-".equals(v); break;
                case 'v': valid = "1".equals(v); validKnown = true; break;
                case 'b': blocked = "1".equals(v); break;
                case 'm': parts.add("נשארו " + v + " מגה זיכרון פנוי"); break;
                case 'g': if ("1".equals(v)) parts.add("השומר היה מושהה"); break;
                default: break;
            }
        }
        if (blocked) parts.add(Math.min(parts.size(), 2), "האינטרנט היה חסום לאפליקציה");
        else if (none) parts.add(Math.min(parts.size(), 2), "לא היה חיבור לרשת");
        else if (validKnown) parts.add(Math.min(parts.size(), 2), valid ? "היה אינטרנט" : "היה חיבור לרשת בלי אינטרנט");
        if (parts.isEmpty()) return "";
        return "באותו רגע: " + String.join(", ", parts);
    }
}
