package com.ticnutai.bsr3synagogue.tv;

import android.app.ActivityManager;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.hardware.display.DisplayManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.view.Display;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Calendar;
import java.util.Collections;
import java.util.Date;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * How the box stands, once a minute, kept on the box (not sent line by line): the screen, the board in
 * front, the network, the power restrictions, the memory, the server. It is what the journal looks back
 * at when something went dark ("the 10 minutes before the silence"), what the daily summary is counted
 * from, and - every 5 minutes, in short - the box beat that tells the server the box itself is alive
 * even when the board's page is not (tv_box_beat).
 *
 * state-YYYYMMDD.jsonl, about 180 bytes a minute, the last 3 days kept (under a megabyte).
 */
final class BoxState {

    private static final String TAG = "ShulHubTvState";
    private static final long EVERY_MS = 60_000L, BEAT_MS = 5 * 60_000L, BEAT_MISSING_MS = 60 * 60_000L, MEM_EVERY_MS = 5 * 60_000L;

    private static volatile long minuteEl = 0, beatEl = 0, memEl = 0;
    private static volatile int memMB = -1;
    private static volatile boolean lowMem = false;
    private static volatile boolean beatMissing = false;
    private static volatile boolean hdmi = true;
    private static volatile JSONObject last;

    private BoxState() {}

    /** The TV at the other end of the cable (from the journal's receiver). */
    static void hdmi(boolean plugged) {
        hdmi = plugged;
    }

    private static String day(long wall) {
        return new SimpleDateFormat("yyyyMMdd", Locale.US).format(new Date(wall));
    }

    private static File file(Context c, String day) {
        return new File(c.getFilesDir(), "state-" + day + ".jsonl");
    }

    /** From the guard's tick: the minute's line, and what hangs on it. */
    static void tick(Context context) {
        long el = SystemClock.elapsedRealtime();
        if (minuteEl != 0 && el - minuteEl < EVERY_MS) return;
        minuteEl = el;
        final Context c = context.getApplicationContext();
        final JSONObject o = now(c);
        last = o;
        JournalStore.io.execute(() -> append(c, o));
        try {
            ExitReasons.summary(c, "f" + (o.optBoolean("front") ? 1 : 0) + " i" + (o.optBoolean("inter") ? 1 : 0) + " n" + o.optString("net")
                + " v" + (o.optBoolean("val") ? 1 : 0) + " b" + (o.optBoolean("blk") ? 1 : 0) + " m" + o.optInt("memMB", -1)
                + " g" + (o.optBoolean("pause") ? 1 : 0));
        } catch (Throwable ignored) { /* the board goes on */ }
        try {
            NetWatch.checkDisagree(c);
        } catch (Throwable ignored) { /* the board goes on */ }
        try {
            BoxEvidence.settingsMaybe(c);
        } catch (Throwable ignored) { /* the board goes on */ }
        JournalStore.io.execute(() -> dayCheck(c));
        if (beatEl == 0 || el - beatEl >= (beatMissing ? BEAT_MISSING_MS : BEAT_MS)) beat(c);
    }

    /** The minute's state; cheap reads only (it is built on the main thread). */
    private static JSONObject now(Context c) {
        JSONObject o = new JSONObject();
        try {
            long el = SystemClock.elapsedRealtime();
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            o.put("t", System.currentTimeMillis()).put("clk", JournalStore.clockTrusted() ? 1 : 0)
                .put("boot", JournalStore.bootKey(c)).put("el", el).put("up", SystemClock.uptimeMillis());
            o.put("inter", pm == null || pm.isInteractive());
            try {
                DisplayManager dm = (DisplayManager) c.getSystemService(Context.DISPLAY_SERVICE);
                Display d = dm == null ? null : dm.getDisplay(Display.DEFAULT_DISPLAY);
                int s = d == null ? Display.STATE_UNKNOWN : d.getState();
                o.put("disp", s == Display.STATE_ON ? "on" : s == Display.STATE_OFF ? "off" : s == Display.STATE_UNKNOWN ? "?" : "doze");
            } catch (Throwable ignored) { /* not known */ }
            o.put("front", BoardGuard.boardInFront()).put("net", NetWatch.wayCode()).put("val", NetWatch.validated()).put("blk", NetWatch.blocked());
            if (pm != null) {
                if (Build.VERSION.SDK_INT >= 33) o.put("lps", pm.isLowPowerStandbyEnabled());
                o.put("idle", pm.isDeviceIdleMode());
            }
            if (memEl == 0 || el - memEl >= MEM_EVERY_MS) {
                memEl = el;
                ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
                if (am != null) {
                    ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
                    am.getMemoryInfo(mi);
                    memMB = (int) (mi.availMem / (1024 * 1024));
                    lowMem = mi.lowMemory;
                }
            }
            o.put("memMB", memMB).put("low", lowMem).put("pause", BoardGuard.paused(c)).put("hdmi", hdmi);
            Boolean srv = NetWatch.serverOk();
            if (srv != null) o.put("srvOk", srv.booleanValue());
            if (Build.VERSION.SDK_INT >= 28) {
                UsageStatsManager usm = (UsageStatsManager) c.getSystemService(Context.USAGE_STATS_SERVICE);
                if (usm != null) o.put("bucket", usm.getAppStandbyBucket());
            }
        } catch (Throwable t) {
            Log.w(TAG, "State not read in full: " + t.getMessage());
        }
        return o;
    }

    private static String lastDay = "";
    private static boolean sinceKept = false;

    /**
     * On `io`: the line appended (no sync: a minute lost to a power cut costs nothing), old days removed.
     *
     * Only on a clock that can be believed. A box without a clock battery comes up after a power cut in 1970
     * or in its firmware's year: its minutes would go into a file of that day, and the clean-up, counting the
     * last 3 days back from that day, would delete the real ones - the very minutes before the power cut that
     * the gap line (held until the clock is known) reads moments later. Minutes dated by such a clock are not
     * worth keeping either: nothing could find them by their time.
     */
    private static void append(Context c, JSONObject o) {
        try {
            // `clk` is how the clock stood when the minute was read (its `t`), not when it is written down.
            if (!JournalStore.unlocked(c) || o.optInt("clk", 0) != 1) return;
            String d = day(o.optLong("t"));
            try (FileOutputStream out = new FileOutputStream(file(c, d), true)) {
                out.write((o.toString() + "\n").getBytes(StandardCharsets.UTF_8));
            }
            if (!sinceKept) {
                // Since when minutes are kept at all: the day summary does not count the hours before it as silent.
                SharedPreferences prefs = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
                if (!prefs.contains("state_since")) prefs.edit().putLong("state_since", o.optLong("t")).apply();
                sinceKept = true;
            }
            if (!d.equals(lastDay)) {
                lastDay = d;
                Set<String> keep = new HashSet<>();
                Calendar cal = Calendar.getInstance();
                for (int i = 0; i < 3; i++) {
                    keep.add("state-" + day(cal.getTimeInMillis()) + ".jsonl");
                    cal.add(Calendar.DAY_OF_YEAR, -1);
                }
                File[] all = c.getFilesDir().listFiles();
                if (all != null) for (File f : all) {
                    if (f.getName().startsWith("state-") && !keep.contains(f.getName())) //noinspection ResultOfMethodCallIgnored
                        f.delete();
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "State not kept: " + t.getMessage());
        }
    }

    private static List<JSONObject> read(Context c, String day) {
        List<JSONObject> out = new ArrayList<>();
        File f = file(c, day);
        if (!f.exists()) return out;
        try (BufferedReader in = new BufferedReader(new InputStreamReader(new FileInputStream(f), StandardCharsets.UTF_8))) {
            String s;
            while ((s = in.readLine()) != null) {
                try {
                    out.add(new JSONObject(s));
                } catch (Exception torn) {
                    // A line cut by the power.
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "State not read: " + t.getMessage());
        }
        return out;
    }

    /* --------------------------------------------------------------- words -- */

    private static String netWords(JSONObject o) {
        if (o.optBoolean("blk")) return "האינטרנט חסום לאפליקציה";
        if ("-".equals(o.optString("net"))) return "אין חיבור לרשת";
        return o.optBoolean("val") ? "האינטרנט עובד" : "אין אינטרנט";
    }

    /** One minute in words: everything for the first, only what changed for the rest. */
    private static String words(JSONObject o, JSONObject before) {
        List<String> p = new ArrayList<>();
        // The first minute says how the screen stood, not that it went off then: it may have been dark for hours.
        if (before == null || o.optBoolean("inter") != before.optBoolean("inter"))
            p.add(o.optBoolean("inter") ? "המסך דלוק" : before == null ? "המסך כבוי" : "המסך כבה");
        if (before == null || o.optBoolean("front") != before.optBoolean("front")) p.add(o.optBoolean("front") ? "הלוח על המסך" : "הלוח לא על המסך");
        String n = netWords(o);
        if (before == null || !n.equals(netWords(before))) p.add(before != null && o.optBoolean("blk") ? "האינטרנט נחסם לאפליקציה" : n);
        if (o.optBoolean("lps") && (before == null || !before.optBoolean("lps"))) p.add("המתנה חסכונית דלוקה");
        if (o.optBoolean("idle") != (before != null && before.optBoolean("idle"))) p.add(o.optBoolean("idle") ? "הקופסה במצב חיסכון עמוק" : "הקופסה יצאה מחיסכון עמוק");
        if (o.has("srvOk") && !o.optBoolean("srvOk") && (before == null || before.optBoolean("srvOk", true))) p.add("השרת לא עונה");
        if (!o.optBoolean("hdmi", true) && (before == null || before.optBoolean("hdmi", true))) p.add("הטלוויזיה כבויה");
        return String.join(" ו", p);
    }

    /**
     * When a silence ends (a gap in the app's run, or a network outage): the minutes before it, in words -
     * "10 הדקות האחרונות שנרשמו לפני השקט: 14:22 המסך דלוק והלוח על המסך והאינטרנט עובד; 14:23 המסך כבה; 14:24 האינטרנט נחסם לאפליקציה".
     *
     * The stamp and the minute's line keep separate times, so the last line before a power cut can come up to a
     * minute after the last stamp (`fromWall`): it is still "before". Without a clock (`toWall == fromWall`) only
     * the boot before's lines are there, and none of them is "after".
     */
    static void beforeSilence(Context context, long fromWall, long toWall) {
        final Context c = context.getApplicationContext();
        JournalStore.io.execute(() -> {
            try {
                List<JSONObject> all = read(c, day(fromWall - 10 * 60_000L));
                if (!day(fromWall - 10 * 60_000L).equals(day(fromWall))) all.addAll(read(c, day(fromWall)));
                if (!day(toWall).equals(day(fromWall))) all.addAll(read(c, day(toWall)));
                List<JSONObject> before = new ArrayList<>();
                JSONObject after = null;
                boolean noAfter = toWall <= fromWall;
                for (JSONObject o : all) {
                    long t = o.optLong("t");
                    if (t >= fromWall - 11 * 60_000L && t <= fromWall + 60_000L && (noAfter || t < toWall)) before.add(o);
                    else if (!noAfter && t >= toWall - 60_000L && after == null) after = o;
                }
                if (before.size() > 10) before = before.subList(before.size() - 10, before.size());
                if (before.isEmpty()) return;
                List<String> said = new ArrayList<>();
                JSONObject prev = null;
                JSONArray kept = new JSONArray();
                for (JSONObject o : before) {
                    // What a minute's line does not have (a new process does not know the server yet) is as it was.
                    JSONObject full = prev == null ? o : new JSONObject(prev.toString());
                    if (prev != null) for (java.util.Iterator<String> it = o.keys(); it.hasNext(); ) {
                        String k = it.next();
                        full.put(k, o.get(k));
                    }
                    String w = words(full, prev);
                    if (!w.isEmpty()) said.add(JournalStore.hhmm(o.optLong("t")) + " " + w);
                    prev = full;
                    kept.put(compact(o));
                }
                // The lines kept, not a span of minutes: a dozing processor leaves fewer lines than minutes.
                String msg = JournalStore.count(before.size(), "הדקה האחרונה שנרשמה", "שתי הדקות האחרונות שנרשמו", "הדקות האחרונות שנרשמו")
                    + " לפני השקט: " + String.join("; ", said);
                if (after != null) {
                    String w = words(after, null);
                    msg += ". אחרי השקט (" + JournalStore.hhmm(after.optLong("t")) + "): " + w;
                    kept.put(compact(after));
                }
                BoxJournal.note(c, "info", "box-before-silence", msg, new JSONObject().put("from", JournalStore.iso(fromWall)).put("lines", kept), 0);
            } catch (Throwable t) {
                Log.w(TAG, "Before-silence not said: " + t.getMessage());
            }
        });
    }

    /** A minute's line with only what the admin may want to see (the details stay under 3000 bytes). */
    private static JSONObject compact(JSONObject o) throws Exception {
        JSONObject k = new JSONObject();
        for (String key : new String[] { "t", "inter", "disp", "front", "net", "val", "blk", "lps", "idle", "memMB", "srvOk", "hdmi" }) {
            if (o.has(key)) k.put(key, o.get(key));
        }
        k.put("t", JournalStore.hhmm(o.optLong("t")));
        return k;
    }

    /* ----------------------------------------------------------------- day -- */

    /** On `io`, every minute: after 03:50, yesterday's summary, once. */
    private static void dayCheck(Context c) {
        try {
            if (!JournalStore.unlocked(c) || !JournalStore.clockTrusted()) return;
            Calendar now = Calendar.getInstance();
            if (now.get(Calendar.HOUR_OF_DAY) * 60 + now.get(Calendar.MINUTE) < 3 * 60 + 50) return;
            Calendar y = Calendar.getInstance();
            y.add(Calendar.DAY_OF_YEAR, -1);
            String yd = day(y.getTimeInMillis());
            SharedPreferences prefs = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
            if (yd.equals(prefs.getString("day_done", ""))) return;
            prefs.edit().putString("day_done", yd).apply();
            List<JSONObject> lines = read(c, yd);
            if (lines.isEmpty()) return;
            Collections.sort(lines, (a, b) -> Long.compare(a.optLong("t"), b.optLong("t")));
            // The day as the calendar has it: 23 or 25 hours when the clock moves for summer time.
            Calendar d0 = Calendar.getInstance();
            d0.setTimeInMillis(y.getTimeInMillis());
            d0.set(Calendar.HOUR_OF_DAY, 0);
            d0.set(Calendar.MINUTE, 0);
            d0.set(Calendar.SECOND, 0);
            d0.set(Calendar.MILLISECOND, 0);
            Calendar d1 = (Calendar) d0.clone();
            d1.add(Calendar.DAY_OF_YEAR, 1);
            long dayStart = d0.getTimeInMillis(), dayEnd = d1.getTimeInMillis();
            // Before the first minute ever kept (the day this version came) nothing was silent: nothing was written yet.
            long since = prefs.getLong("state_since", 0);
            long at = since > dayStart ? Math.min(since, lines.get(0).optLong("t")) : dayStart;
            int awakeBoard = 0, asleep = 0, net = 0, srvDown = 0, minMem = Integer.MAX_VALUE;
            long runStart = 0, runEnd = 0, bestStart = 0, bestEnd = 0, prevT = 0, missingMs = 0;
            for (JSONObject o : lines) {
                long t = o.optLong("t");
                // Silence is the gaps between the lines, not 1440 less their count: a minute is a little over 60 seconds.
                if (t - at > 2 * 60_000L) missingMs += t - at - 60_000L;
                at = Math.max(at, t);
                boolean inter = o.optBoolean("inter", true);
                if (inter && o.optBoolean("front")) awakeBoard += 1;
                if (!inter) {
                    asleep += 1;
                    if (runStart == 0 || t - prevT > 3 * 60_000L) runStart = t;
                    runEnd = t;
                    if (runEnd - runStart > bestEnd - bestStart) {
                        bestStart = runStart;
                        bestEnd = runEnd;
                    }
                } else {
                    runStart = 0;
                }
                if (o.optBoolean("val") && !o.optBoolean("blk")) net += 1;
                if (o.has("srvOk") && !o.optBoolean("srvOk")) srvDown += 1;
                int m = o.optInt("memMB", -1);
                if (m > 0) minMem = Math.min(minMem, m);
                prevT = t;
            }
            if (dayEnd - at > 2 * 60_000L) missingMs += dayEnd - at - 60_000L;
            int count = lines.size();
            List<String> p = new ArrayList<>();
            p.add("הקופסה הייתה ערה עם הלוח " + JournalStore.span(awakeBoard * 60_000L));
            if (asleep > 0) p.add("ישנה " + JournalStore.span(asleep * 60_000L)
                + (bestEnd > bestStart ? " (הכי ארוך: " + JournalStore.hhmm(bestStart) + " עד " + JournalStore.hhmm(bestEnd) + ")" : ""));
            p.add("אינטרנט " + Math.round(100.0 * net / count) + "% מהזמן");
            if (srvDown > 0) p.add("השרת לא ענה " + JournalStore.span(srvDown * 60_000L));
            if (minMem != Integer.MAX_VALUE) p.add("הכי מעט זיכרון פנוי: " + minMem + " מגה");
            if (missingMs >= 5 * 60_000L) p.add("במשך " + JournalStore.span(missingMs) + " לא נרשם דבר (הקופסה כבויה, המעבד מורדם או שהאפליקציה לא רצה)");
            String dd = yd.substring(6, 8) + "." + yd.substring(4, 6);
            BoxJournal.note(c, "info", "box-day", "סיכום יממה (" + dd + "): " + String.join("; ", p),
                new JSONObject().put("day", yd).put("minutes", count).put("awakeBoard", awakeBoard).put("asleep", asleep)
                    .put("net", net).put("srvDown", srvDown).put("minMem", minMem == Integer.MAX_VALUE ? -1 : minMem), 0);
        } catch (Throwable t) {
            Log.w(TAG, "Day summary not said: " + t.getMessage());
        }
    }

    /* ---------------------------------------------------------------- beat -- */

    private static volatile long soonEl = 0;

    /** The network came back: the server is told at once (at most every 20 seconds). */
    static void beatSoon(Context context) {
        long el = SystemClock.elapsedRealtime();
        if (soonEl != 0 && el - soonEl < 20_000L) return;
        soonEl = el;
        beat(context.getApplicationContext());
    }

    /** The box beat (tv_box_beat): the box is alive, with its state in short. On the journal's network thread. */
    private static void beat(Context context) {
        final Context c = context.getApplicationContext();
        beatEl = SystemClock.elapsedRealtime();
        final JSONObject state = last;
        try {
            JournalStore.net.execute(() -> {
                try {
                    String[] who = BoxShell.identity(c);
                    if (who == null) return;
                    JSONObject s = new JSONObject();
                    if (state != null) for (String k : new String[] { "inter", "disp", "front", "net", "val", "blk", "lps", "idle", "memMB", "low", "pause", "hdmi", "srvOk", "bucket" }) {
                        if (state.has(k)) s.put(k, state.get(k));
                    }
                    s.put("ver", BuildConfig.VERSION_NAME).put("boot", JournalStore.bootKey(c)).put("upMin", SystemClock.elapsedRealtime() / 60_000L)
                        .put("at", JournalStore.iso(System.currentTimeMillis())).put("clk", JournalStore.clockTrusted() ? 1 : 0)
                        .put("shell", BoxShell.enabled(c));
                    BoxId.put(c, s);
                    JSONObject body = new JSONObject().put("p_device_id", who[2]).put("p_secret", who[3]).put("p_state", s);
                    String answer = BoxShell.post("beat", who[0] + "/rest/v1/rpc/tv_box_beat", who[1], body.toString());
                    beatMissing = false;
                    // The screen's name in the admin site comes back with the beat: the box takes it as its own name.
                    String screenName = "";
                    try {
                        JSONObject a = new JSONObject(answer);
                        screenName = a.optString("name", "");
                        // And the synagogue's Wi-Fi, kept on the box for when it loses its network (NetRescue).
                        NetRescue.store(c, a);
                    } catch (Throwable ignored) { /* an older server: no name */ }
                    BoxId.afterBeat(c, screenName);
                } catch (NetWatch.HttpError e) {
                    // A server without the box beat yet (the migration not applied): asked again in an hour.
                    if (e.status == 404) beatMissing = true;
                } catch (Throwable t) {
                    Log.w(TAG, "Box beat not sent: " + t.getMessage());
                }
            });
        } catch (Throwable ignored) { /* the board goes on */ }
    }
}
