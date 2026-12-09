package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebView;

import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * "Last alive", and what it says when the app comes up again.
 *
 * Until 1.52 the journal's first line only guessed ("the box went on less than 5 minutes ago"). A box that
 * is switched off by a power cut writes nothing on its way out; a box that is shut down properly is told
 * (ACTION_SHUTDOWN); an app that Android killed is told nothing either. So the app leaves a small stamp on
 * the disk once a minute (alive.json: the time, the time since boot, the boot count, the process, whether
 * the screen was on and the board in front, the network), and one more, synced, when the box is told it is
 * shutting down. The next start reads it before anything else writes, and knows:
 *
 *   another boot, with the shutdown mark  - the box was shut down or restarted in order (`reboot`);
 *   another boot, without it              - the power went, the plug was pulled, the system crashed or a
 *                                           hardware watchdog restarted it (`power`);
 *   the same boot, another process        - the app died and the box stayed on (`appdied`), and from the
 *                                           two clocks (time since boot counts a sleeping processor, uptime
 *                                           does not) how much of that time the processor slept.
 *
 * The time of each of these is to within a minute, the stamp's interval - while the box was awake. Stamps
 * stop when the processor sleeps, so for a box that was asleep (or whose app had stopped) at its last stamp
 * only the last sign of life is known, and the line says so. A box that came up without a
 * clock holds the line until its clock is known (or for 15 minutes), so that a darkness is never measured
 * from a wrong clock.
 */
final class BoxStamp {

    private static final String TAG = "ShulHubTvStamp";
    private static final String FILE = "alive.json";
    private static final long EVERY_MS = 60_000L;
    private static final long HOLD_MAX_MS = 15 * 60_000L;

    private static volatile JSONObject prev;
    private static boolean prevRead = false; // io only
    private static volatile long lastWriteEl = 0;
    private static volatile long shutdownAt = 0;
    private static volatile boolean shutdownUserspace = false;
    private static volatile boolean started = false;
    private static int startTries = 0;
    /** A gap line waiting for the clock (io only). */
    private static JSONObject held;
    private static long heldSinceEl = 0;

    private BoxStamp() {}

    /** The stamp the previous process left (null when there was none: a fresh install or 1.52 and earlier). */
    static JSONObject previous() {
        return prev;
    }

    /** On `io`, once, before the first stamp of this process is written. */
    private static void readPrevious(Context c) {
        if (prevRead || !JournalStore.unlocked(c)) return;
        prevRead = true;
        try {
            File f = new File(c.getFilesDir(), FILE), part = new File(f.getPath() + ".part");
            File from = f.exists() ? f : part.exists() ? part : null;
            if (from != null) prev = new JSONObject(JournalStore.read(from));
        } catch (Throwable t) {
            Log.w(TAG, "The last stamp could not be read: " + t.getMessage());
        }
    }

    /** What the stamp says now; built on the calling thread (cheap: in-memory values and two system calls). */
    static JSONObject now(Context c) {
        JSONObject o = new JSONObject();
        try {
            long[] trusted = JournalStore.trustedMoment();
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            o.put("wall", System.currentTimeMillis()).put("el", SystemClock.elapsedRealtime()).put("up", SystemClock.uptimeMillis())
                .put("boot", JournalStore.bootKey(c)).put("pid", android.os.Process.myPid()).put("ver", BuildConfig.VERSION_NAME)
                .put("inter", pm == null || pm.isInteractive()).put("front", BoardGuard.boardInFront())
                .put("net", NetWatch.wayCode()).put("val", NetWatch.validated()).put("blocked", NetWatch.blocked())
                .put("trustedWall", trusted[0]).put("trustedEl", trusted[1])
                .put("shutdownAt", shutdownAt).put("shutdownUserspace", shutdownUserspace);
            if (Build.VERSION.SDK_INT >= 33 && pm != null) o.put("lps", pm.isLowPowerStandbyEnabled());
        } catch (Throwable ignored) {
            // A stamp with what could be read.
        }
        return o;
    }

    /** From the guard's tick: a stamp every minute. */
    static void tick(Context context) {
        long el = SystemClock.elapsedRealtime();
        if (lastWriteEl != 0 && el - lastWriteEl < EVERY_MS) return;
        writeNow(context);
    }

    /** A stamp now (and at the screen going off: the box may not get another minute). */
    static void writeNow(Context context) {
        final Context c = context.getApplicationContext();
        lastWriteEl = SystemClock.elapsedRealtime();
        final JSONObject o = now(c);
        JournalStore.io.execute(() -> write(c, o));
    }

    /** ACTION_SHUTDOWN: the mark that tells the next start this was in order. Waits for the disk when it may. */
    static void shutdown(Context context, boolean userspace) {
        final Context c = context.getApplicationContext();
        shutdownAt = System.currentTimeMillis();
        shutdownUserspace = userspace;
        final JSONObject o = now(c);
        JournalStore.io.execute(() -> write(c, o));
    }

    private static void write(Context c, JSONObject o) {
        try {
            readPrevious(c);
            if (!JournalStore.unlocked(c)) return;
            File f = new File(c.getFilesDir(), FILE), part = new File(f.getPath() + ".part");
            try (FileOutputStream out = new FileOutputStream(part)) {
                out.write(o.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            //noinspection ResultOfMethodCallIgnored
            part.renameTo(f);
        } catch (Throwable t) {
            Log.w(TAG, "Could not write the stamp: " + t.getMessage());
        }
    }

    /* ------------------------------------------------------------- start -- */

    /** From the guard's start: what happened since the last stamp, said once per process. */
    static synchronized void atStart(Context context) {
        if (started) return;
        started = true;
        final Context c = context.getApplicationContext();
        JournalStore.io.execute(() -> startTask(c));
    }

    private static void startTask(Context c) {
        try {
            if (!JournalStore.unlocked(c)) {
                // A box at a locked boot: its storage opens a moment later.
                if (startTries++ < 40) new Handler(Looper.getMainLooper()).postDelayed(() -> JournalStore.io.execute(() -> startTask(c)), 15_000L);
                return;
            }
            readPrevious(c);
            long exitAt = 0;
            try {
                exitAt = ExitReasons.scan(c);
            } catch (Throwable t) {
                Log.w(TAG, "Exit reasons not read: " + t.getMessage());
            }
            JSONObject gap = verdict(c, exitAt);
            if (gap != null) {
                if (JournalStore.clockTrusted()) {
                    sayGap(c, gap);
                } else {
                    held = gap;
                    heldSinceEl = SystemClock.elapsedRealtime();
                }
            }
            startLine(c);
        } catch (Throwable t) {
            Log.w(TAG, "The start was not read: " + t.getMessage());
        }
    }

    /** From the journal's tick: a held gap line is said once the clock is known, or after 15 minutes. */
    static void flushHeld(Context context) {
        final Context c = context.getApplicationContext();
        JournalStore.io.execute(() -> {
            try {
                if (held == null) return;
                if (!JournalStore.clockTrusted() && SystemClock.elapsedRealtime() - heldSinceEl < HOLD_MAX_MS) return;
                JSONObject g = held;
                held = null;
                sayGap(c, g);
            } catch (Throwable t) {
                Log.w(TAG, "The held gap was not said: " + t.getMessage());
            }
        });
    }

    /** The verdict, in times since boot; turned into wall times only when it is said. */
    private static JSONObject verdict(Context c, long exitAt) throws Exception {
        JSONObject p = prev;
        if (p == null) return null;
        long el = SystemClock.elapsedRealtime(), up = SystemClock.uptimeMillis();
        boolean newBoot = !JournalStore.bootKey(c).equals(p.optString("boot")) || el < p.optLong("el");
        JSONObject g = new JSONObject().put("prev", p).put("newBoot", newBoot).put("exitAt", exitAt);
        if (newBoot) {
            g.put("verdict", p.optLong("shutdownAt") != 0 ? "reboot" : "power");
        } else if (p.optInt("pid") != android.os.Process.myPid()) {
            g.put("verdict", "appdied");
            long asleep = (el - p.optLong("el")) - (up - p.optLong("up"));
            g.put("asleepMs", Math.max(0, asleep));
        } else {
            g.put("verdict", "svc");
        }
        return g;
    }

    /** The previous stamp's wall time, as well as it can be known now. */
    private static long prevWall(Context c, JSONObject p) {
        long nowWall = System.currentTimeMillis(), nowEl = SystemClock.elapsedRealtime();
        if (JournalStore.bootKey(c).equals(p.optString("boot")) && p.optLong("el") <= nowEl) {
            // The same boot: the time since boot is a clock that was never set wrong.
            return nowWall - (nowEl - p.optLong("el"));
        }
        long tw = p.optLong("trustedWall"), te = p.optLong("trustedEl");
        if (tw > 0) return tw + (p.optLong("el") - te);
        return p.optLong("wall");
    }

    /**
     * The gap, in words. Two things it must not claim:
     *   - that the box went off at the last stamp. Stamps stop whenever the processor sleeps (low power
     *     standby cuts the app's hold on it with the screen off) or the app is gone, so on a box that is dark
     *     from the afternoon on, the last stamp is the start of its sleep - a power cut at night would read as
     *     "went off at 14:05". When the box was asleep, or the app had stopped, at the last stamp, it says the
     *     last sign of life and that the moment it went off is not known;
     *   - hours read from a clock that is not set yet. A line held for the clock is said after 15 minutes even
     *     without one: then the times this boot's clock gives are left out of the words (the details keep them).
     */
    private static void sayGap(Context c, JSONObject g) throws Exception {
        JSONObject p = g.getJSONObject("prev");
        String verdict = g.getString("verdict");
        long nowWall = System.currentTimeMillis(), nowEl = SystemClock.elapsedRealtime();
        boolean clock = JournalStore.clockTrusted();
        boolean newBoot = g.optBoolean("newBoot");
        long from = prevWall(c, p);
        // The boot before had its clock known at some point: its stamps' times hold, whatever this clock says.
        boolean fromKnown = newBoot ? p.optLong("trustedWall") > 0 : clock;
        long to;
        String msg;
        String level = "warn";
        String noClock = " (השעה המדויקת לא ידועה, כי שעון הקופסה עוד לא כוון)";
        JSONObject d = new JSONObject().put("verdict", verdict).put("prevBoot", p.optString("boot")).put("boot", JournalStore.bootKey(c));
        if ("svc".equals(verdict)) {
            BoxJournal.note(c, "info", "box-guard", "השומר של האפליקציה הופעל מחדש, והאפליקציה עצמה לא נסגרה", d, 0);
            return;
        }
        if (!"appdied".equals(verdict)) {
            to = nowWall - nowEl; // the moment this boot began
            String up = clock ? " ועלתה שוב ב-" + JournalStore.hhmm(to) : " ועלתה שוב" + noClock;
            if ("reboot".equals(verdict)) {
                long sd = p.optLong("shutdownAt");
                if (sd > 0 && sd >= from - 120_000L) from = Math.max(from, sd);
                msg = "הקופסה כובתה או הופעלה מחדש בצורה מסודרת" + (fromKnown ? " ב-" + JournalStore.hhmm(from) : "") + up
                    + (clock && fromKnown && to - from > 5 * 60_000L ? ", אחרי " + JournalStore.span(to - from) : "");
                d.put("userspace", p.optBoolean("shutdownUserspace", false));
            } else {
                level = "error";
                long exitAt = g.optLong("exitAt");
                // The app's main process ended after the last stamp and before this boot: it stopped first.
                boolean appStopped = exitAt > 0 && exitAt >= from - 5_000L && (!clock || exitAt <= to);
                boolean asleep = !p.optBoolean("inter", true);
                String why = " (כנראה הפסקת חשמל או שתקע החשמל נותק)";
                if (appStopped || asleep) {
                    long last = appStopped ? exitAt : from;
                    String sign = fromKnown ? "הסימן האחרון שלה היה ב-" + JournalStore.hhmm(last) : "הסימן האחרון שלה נרשם לפני כן";
                    msg = "הקופסה כבתה בלי כיבוי מסודר" + why + up + ". מתי בדיוק היא כבתה לא ידוע: " + sign
                        + (appStopped ? ", כשהאפליקציה הפסיקה לפעול" : ", כשהקופסה כבר ישנה (המסך כבוי)");
                    // The darkness on the wall began then, whenever the power went.
                    from = last;
                    d.put("offKnown", false).put("lastAliveAt", JournalStore.iso(last)).put("lastAlive", appStopped ? "appStopped" : "asleep");
                } else {
                    msg = "הקופסה כבתה בלי כיבוי מסודר" + (fromKnown ? " בסביבות " + JournalStore.hhmm(from) : "") + why + up
                        + (clock && fromKnown ? ", אחרי " + JournalStore.span(to - from) : "");
                    d.put("offKnown", true);
                }
            }
        } else {
            to = nowWall - (nowEl - BoardApp.procStartEl);
            long exitAt = g.optLong("exitAt");
            // Android's own record of the exit is to the second; the stamp only to the minute.
            if (exitAt > 0 && exitAt >= from - 5_000L && exitAt <= to) from = exitAt;
            if (to - from < 90_000L) return; // an update or a quick restart: the exit line says it
            long asleep = g.optLong("asleepMs");
            // The same boot: both times come from this clock, so the length holds even when the hours do not.
            msg = (clock ? "האפליקציה הפסיקה לפעול בסביבות " + JournalStore.hhmm(from) + " ועלתה שוב ב-" + JournalStore.hhmm(to)
                    : "האפליקציה הפסיקה לפעול ועלתה שוב אחרי " + JournalStore.span(to - from) + noClock)
                + ", והקופסה עצמה לא כבתה"
                + (asleep >= 60_000L ? "; " + JournalStore.span(asleep) + " מתוך הזמן הזה המעבד של הקופסה היה מורדם" : "");
            d.put("asleepMin", asleep / 60_000L);
        }
        d.put("from", JournalStore.iso(from)).put("to", JournalStore.iso(to)).put("clockKnown", clock);
        if (clock || !newBoot) d.put("darkMin", Math.max(0, to - from) / 60_000L);
        JSONObject last = new JSONObject(p.toString());
        last.remove("trustedWall");
        last.remove("trustedEl");
        d.put("lastState", last);
        // `from` of a boot before comes from that boot's clock: OTHER_BOOT keeps it from being moved by this one's.
        BoxJournal.noteAt(c, level, "box-gap", msg, d, JournalStore.PIN | JournalStore.SYNC | (newBoot ? JournalStore.OTHER_BOOT : 0), from);
        // What led up to it, and what the system itself recorded around it. Without a clock this boot's moments
        // cannot be compared with the boot before's: only what came before the last sign of life is looked at.
        boolean oneClock = clock || !newBoot;
        BoxState.beforeSilence(c, from, oneClock ? to : from);
        BoxEvidence.usage(c, from - 10 * 60_000L, oneClock ? nowWall : from + 24 * 60 * 60_000L);
        if (newBoot) BoxEvidence.bootReason(c);
    }

    /** The line that says the app is up: how, on which run of the box, with what. */
    private static void startLine(Context c) throws Exception {
        long el = SystemClock.elapsedRealtime();
        SharedPreferences prefs = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
        String via = BoardApp.via();
        int boot = JournalStore.bootCount(c);
        JSONObject d = new JSONObject().put("via", via).put("bootCount", boot).put("shell", BoxShell.enabled(c))
            .put("code", BuildConfig.VERSION_CODE).put("firstJournal", prev == null);
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        String webview = "";
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                android.content.pm.PackageInfo wv = WebView.getCurrentWebViewPackage();
                if (wv != null) webview = wv.versionName;
            }
        } catch (Throwable ignored) {
            // Not known on this box.
        }
        d.put("webview", webview);
        try {
            if (Build.VERSION.SDK_INT >= 30) d.put("lmk", android.app.ActivityManager.isLowMemoryKillReportSupported());
        } catch (Throwable ignored) {
            // Not known on this box.
        }
        boolean lps = false, exempt = false;
        try {
            if (Build.VERSION.SDK_INT >= 33 && pm != null) lps = pm.isLowPowerStandbyEnabled();
            if (Build.VERSION.SDK_INT >= 34 && pm != null) exempt = pm.isExemptFromLowPowerStandby();
        } catch (Throwable ignored) {
            // Not known on this box.
        }
        d.put("lps", lps).put("lpsExempt", exempt);
        // Android 15 hands BOOT_COMPLETED to an app on its first start after a force stop as well (seen on the
        // emulator, 9.12.2026: "after the box was switched on" with the box up for half an hour). The boot
        // broadcast is believed only when the box did come up a short while ago.
        String door = via.startsWith("boot:") && !via.contains("PACKAGE_REPLACED") && el > 10 * 60_000L ? "activity" : via;
        BoxJournal.note(c, "info", "box-start", "האפליקציה עלתה " + viaHe(door) + " (הקופסה דלוקה ברציפות כבר " + JournalStore.span(el)
            + (boot >= 0 ? ", הדלקה מספר " + boot : "") + ")", d, JournalStore.PIN);

        String oldVer = prefs.getString("ver_seen", ""), oldWv = prefs.getString("webview_seen", "");
        if (!oldVer.isEmpty() && !oldVer.equals(BuildConfig.VERSION_NAME)) {
            BoxJournal.note(c, "info", "box-update", "האפליקציה עודכנה מגרסה " + oldVer + " לגרסה " + BuildConfig.VERSION_NAME,
                new JSONObject().put("from", oldVer).put("to", BuildConfig.VERSION_NAME), 0);
        }
        if (!oldWv.isEmpty() && !webview.isEmpty() && !oldWv.equals(webview)) {
            BoxJournal.note(c, "info", "box-update", "רכיב הדפדפן של מערכת הקופסה עודכן לגרסה " + webview,
                new JSONObject().put("from", oldWv).put("to", webview), 0);
        }
        prefs.edit().putString("ver_seen", BuildConfig.VERSION_NAME).putString("webview_seen", webview).putBoolean("lps", lps).apply();
        if (lps) {
            BoxJournal.note(c, "warn", "box-power", exempt
                ? "המתנה חסכונית של הטלוויזיה דלוקה בקופסה הזאת, אבל האפליקציה פטורה ממנה"
                : "המתנה חסכונית של הטלוויזיה דלוקה בקופסה הזאת: כשהמסך כבוי היא מנתקת את האפליקציה מהאינטרנט ומרדימה את המעבד למרות בקשת האפליקציה",
                new JSONObject().put("lps", true).put("lpsExempt", exempt), JournalStore.PIN);
        }
    }

    /** Which door started the app, as a gabbai would say it. */
    static String viaHe(String via) {
        if (via == null) return "";
        if (via.startsWith("boot:")) return via.contains("PACKAGE_REPLACED") ? "אחרי עדכון של האפליקציה" : "אחרי הדלקת הקופסה";
        switch (via) {
            case "keepalive": return "על ידי בדיקת הרבע שעה";
            case "nightly": return "על ידי ההפעלה הלילית";
            case "activity": return "כשהלוח נפתח";
            case "command": return "בפקודה מהקופסה";
            default: return "כשהמערכת הפעילה מחדש את השומר של הלוח";
        }
    }
}
