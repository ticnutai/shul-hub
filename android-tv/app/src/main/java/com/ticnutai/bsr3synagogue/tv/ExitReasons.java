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
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Set;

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
    private static final long DAY_MS = 24 * 60 * 60_000L;
    /** The crash's details, so that the line's own fields still fit under JournalStore's 3000 bytes. */
    private static final int CRASH_DETAILS_MAX = 2700;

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
        long now = System.currentTimeMillis();
        long bootStart = now - SystemClock.elapsedRealtime();
        String boot = JournalStore.bootKey(c);
        // The last scan was in this boot: whatever Android added since happened in this boot too.
        boolean sameBoot = boot.equals(prefs.getString("exit_seen_boot", ""));
        if (Build.VERSION.SDK_INT >= 30) {
            ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
            List<ApplicationExitInfo> all = am == null ? null : am.getHistoricalProcessExitReasons(null, 0, 16);
            // A record is known by what it is, not by being later than the last one seen: an exit dated by a
            // clock that was wrong (after a power cut, no network time) is earlier than one seen before it.
            Set<String> seenKeys = readKeys(prefs.getString("exit_seen_keys", null));
            // Only before the first scan that kept them: the old high-water mark, or the last week.
            long seen = prefs.getLong("exit_seen_ts", -1);
            long floor = seen >= 0 ? seen : now - FIRST_RUN_BACK_MS;
            List<ApplicationExitInfo> fresh = new ArrayList<>();
            JSONArray keys = new JSONArray();
            if (all != null) {
                for (ApplicationExitInfo x : all) {
                    String key = key(x);
                    keys.put(key);
                    if (seenKeys != null ? !seenKeys.contains(key) : x.getTimestamp() > floor) fresh.add(x);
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
                say(c, prefs, x, joined ? crash : null, !thisBoot(sameBoot, x.getTimestamp(), bootStart, now));
            }
            // Android keeps at most 16 per app, newest first: the set of this scan is all a later one needs.
            if (all != null) prefs.edit().putString("exit_seen_keys", keys.toString()).putString("exit_seen_boot", boot).apply();
        }
        if (crash != null && !crashSaid) sayCrash(c, prefs, crash, null, !thisBoot(sameBoot, crash.optLong("at"), bootStart, now));
        if (crash != null) //noinspection ResultOfMethodCallIgnored
            new File(c.getFilesDir(), BoardApp.CRASH_FILE).delete();
        // Before Android 11 there are no records, only the crash file, which each scan deletes: a later one in
        // this boot is of this boot too. (From 11 the boot is kept above, only with the keys it goes with.)
        if (Build.VERSION.SDK_INT < 30) prefs.edit().putString("exit_seen_boot", boot).apply();
        return newestMain;
    }

    private static String key(ApplicationExitInfo x) {
        return x.getPid() + ":" + x.getTimestamp() + ":" + x.getProcessName();
    }

    /** The keys the last scan kept; null before the first scan that kept any (an app before this one). */
    private static Set<String> readKeys(String saved) {
        if (saved == null) return null;
        Set<String> out = new HashSet<>();
        try {
            JSONArray a = new JSONArray(saved);
            for (int i = 0; i < a.length(); i++) out.add(a.optString(i));
            return out;
        } catch (Throwable t) {
            return null;
        }
    }

    /**
     * Certainly an exit of this boot, so that the time since boot can put its moment right later
     * (JournalStore.note). When in doubt it is not: the line is then marked unsure rather than moved by
     * this boot's clock.
     */
    private static boolean thisBoot(boolean sameBoot, long at, long bootStart, long now) {
        return sameBoot && at >= bootStart && at <= now;
    }

    /** " (ב-14:05)", or nothing when the clock that dated the moment was not right (1970, the firmware's year). */
    private static String atHe(long at) {
        return at >= BuildConfig.BUILD_TIME - DAY_MS ? " (ב-" + JournalStore.hhmm(at) + ")" : "";
    }

    /**
     * The line's flags. A moment of another boot dated by a wrong clock can never be put right: it is marked
     * unsure here too, since JournalStore.note marks it only while this run's clock is wrong - once the time
     * has come from the network the line would keep 1970 as a believed time.
     */
    private static int flags(JSONObject d, long at, boolean otherBoot) throws Exception {
        if (!otherBoot) return JournalStore.PIN;
        if (at < BuildConfig.BUILD_TIME - DAY_MS) d.put("clockUnsure", true);
        return JournalStore.PIN | JournalStore.OTHER_BOOT;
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

    private static void say(Context c, SharedPreferences prefs, ApplicationExitInfo x, JSONObject crash, boolean otherBoot) throws Exception {
        if (crash != null) {
            sayCrash(c, prefs, crash, x, otherBoot);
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
            msg = he + atHe(x.getTimestamp()) + (state.isEmpty() ? "" : ". " + state);
            level = reason == ApplicationExitInfo.REASON_CRASH || reason == ApplicationExitInfo.REASON_CRASH_NATIVE
                || reason == ApplicationExitInfo.REASON_ANR ? "error"
                : reason == ApplicationExitInfo.REASON_PACKAGE_UPDATED || reason == ApplicationExitInfo.REASON_EXIT_SELF ? "info" : "warn";
        } else {
            // Another process of the app - in practice the browser part that draws the board, which ends with the
            // app (seen on the emulator after every update and crash): said plainly, as a cause only when it is one.
            msg = "רכיב הדפדפן שמציג את הלוח נסגר" + (serious ? ": " + he : "") + atHe(x.getTimestamp());
            level = serious ? "warn" : "info";
        }
        // `main`: the app itself, or only a part of it (the admin's outage column says which).
        JSONObject d = details(x).put("reasonHe", he).put("main", main);
        BoxJournal.noteAt(c, level, "box-exit", msg, d, flags(d, x.getTimestamp(), otherBoot), x.getTimestamp());
    }

    private static JSONObject details(ApplicationExitInfo x) throws Exception {
        String desc = x.getDescription() == null ? "" : x.getDescription();
        if (desc.length() > 300) desc = desc.substring(0, 300);
        byte[] summary = x.getProcessStateSummary();
        return new JSONObject()
            .put("reason", reasonRaw(x.getReason())).put("status", x.getStatus()).put("importance", x.getImportance())
            .put("pss", x.getPss()).put("rss", x.getRss()).put("processName", x.getProcessName()).put("description", desc)
            .put("summary", ours(summary))
            .put("exitAt", JournalStore.iso(x.getTimestamp()));
    }

    /** The crash as the app wrote it down, joined to Android's record where there is one. */
    private static void sayCrash(Context c, SharedPreferences prefs, JSONObject crash, ApplicationExitInfo x, boolean otherBoot) throws Exception {
        long at = x != null ? x.getTimestamp() : crash.optLong("at");
        JSONArray frames = crash.optJSONArray("frames");
        String top = frames != null && frames.length() > 0 ? frames.optString(0) : "";
        String sig = crash.optString("cls") + "@" + top;
        int n = sig.equals(prefs.getString("crash_sig", "")) ? prefs.getInt("crash_n", 1) + 1 : 1;
        prefs.edit().putString("crash_sig", sig).putInt("crash_n", n).apply();
        long upAgain = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - BoardApp.procStartEl);
        JSONObject d = x != null ? details(x) : new JSONObject();
        // Fitted here: over the limit, JournalStore would drop the whole crash (the biggest key) - class, frames
        // and all - while the file it came from is deleted below.
        d.put("crash", fitCrash(crash, 10, 160)).put("repeat", n).put("reasonHe", "האפליקציה קרסה בגלל שגיאה בתוכנה").put("main", true);
        if (size(d) > CRASH_DETAILS_MAX) {
            // Android's raw words go first: the summary is said in Hebrew in the message.
            d.remove("description");
            d.remove("summary");
        }
        for (int keep = 9; keep >= 3 && size(d) > CRASH_DETAILS_MAX; keep--) d.put("crash", fitCrash(crash, keep, 120));
        boolean saved = size(d) <= CRASH_DETAILS_MAX;
        String state = x != null ? stateHe(x.getProcessStateSummary()) : "";
        String up = JournalStore.clockTrusted() ? " היא עלתה שוב ב-" + JournalStore.hhmm(upAgain) : " היא עלתה שוב";
        BoxJournal.noteAt(c, "error", "box-exit", "האפליקציה קרסה"
            + (at >= BuildConfig.BUILD_TIME - DAY_MS ? " ב-" + JournalStore.hhmm(at) : "") + " בגלל שגיאה בתוכנה;"
            + (saved ? " הפרטים נשמרו ביומן." : "") + up
            + (n > 1 ? " (אותה שגיאה בפעם ה-" + n + ")" : "") + (state.isEmpty() ? "" : ". " + state),
            d, flags(d, at, otherBoot), at);
    }

    /** The crash file, cut: the first `frames` frames, each at most `width` characters; the class and where it began stay. */
    private static JSONObject fitCrash(JSONObject crash, int frames, int width) throws Exception {
        JSONObject o = new JSONObject();
        for (Iterator<String> it = crash.keys(); it.hasNext(); ) {
            String k = it.next();
            if (!k.equals("frames")) o.put(k, crash.get(k));
        }
        if (crash.has("msg")) o.put("msg", cut(crash.optString("msg"), 200));
        if (crash.has("cause")) o.put("cause", cut(crash.optString("cause"), 150));
        if (crash.has("causeAt")) o.put("causeAt", cut(crash.optString("causeAt"), width));
        JSONArray all = crash.optJSONArray("frames");
        if (all != null) {
            JSONArray some = new JSONArray();
            for (int i = 0; i < all.length() && i < frames; i++) some.put(cut(all.optString(i), width));
            o.put("frames", some);
            // How many the app wrote down, when not all of them are here.
            if (all.length() > frames) o.put("framesAll", all.length());
        }
        return o;
    }

    private static String cut(String s, int max) {
        return s.length() > max ? s.substring(0, max - 1) + "…" : s;
    }

    private static int size(JSONObject d) {
        return d.toString().getBytes(StandardCharsets.UTF_8).length;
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
    /**
     * The app's own summary ("f1 i1 n- v1 ...", plain letters and digits), or "" when the bytes are not it.
     * The browser component inside the app sets its own summary in the same process (its version and a
     * binary hash), and the last one set is what Android keeps: read as the app's, its bytes made false
     * words ("f67..." -> "the board was not on the screen") and a zero character that made the server
     * refuse the whole journal (seen on the second box, 10.12.2026).
     */
    static String ours(byte[] summary) {
        if (summary == null || summary.length == 0 || summary.length > 200) return "";
        for (byte b : summary) if (b < 0x20 || b > 0x7e) return "";
        return new String(summary, StandardCharsets.US_ASCII);
    }

    static String stateHe(byte[] summary) {
        String s = ours(summary);
        if (s.isEmpty()) return "";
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
