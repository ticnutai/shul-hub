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
import java.util.concurrent.TimeUnit;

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
 *   another boot, right after a restart   - the same (`reboot`, `asked`): a restart sent from the server
 *     the app was told to run               goes through the box's command line (BoxShell), and a plain
 *                                           `reboot` there takes the box down without the system's
 *                                           shutdown, so no mark - the request is stamped first instead;
 *   another boot, without either          - the power went, the plug was pulled, the system crashed or a
 *                                           hardware watchdog restarted it (`power`);
 *   the same boot, another process        - the app died and the box stayed on (`appdied`), and from the
 *                                           two clocks (time since boot counts a sleeping processor, uptime
 *                                           does not) how much of that time the processor slept.
 *
 * The time of each of these is to within a minute, the stamp's interval - while the box was awake. Stamps
 * stop when the processor sleeps, so for a box that was asleep (or whose app had stopped) at its last stamp
 * only the last sign of life is known, and the line says so. A box that came up without a
 * clock holds the line until its clock is known (or for 15 minutes), so that a darkness is never measured
 * from a wrong clock. While it holds it, the line rides in this boot's stamps (`held`): if this process does
 * not live to say it, the next start says it first - from the boot that held it, by that boot's clock when it
 * was ever set - and then judges the stamp itself, so a second power cut within the hold is a line of its own.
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
    /** A restart (or shutdown) the app was told to run: when (time since boot), and which. */
    private static volatile long restartAskedEl = 0;
    private static volatile String restartKind = "";
    /** A boot whose last stamp is this close after the request is that restart. */
    private static final long ASKED_MS = 5 * 60_000L;
    private static volatile boolean started = false;
    private static int startTries = 0;
    /** A gap line waiting for the clock (io only). */
    private static JSONObject held;
    private static long heldSinceEl = 0;
    /** The stamp last written (io only): written again without the held line once that is said. */
    private static JSONObject lastStamp;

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
            if (restartAskedEl != 0) o.put("restartAskedEl", restartAskedEl).put("restartKind", restartKind);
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
        JournalStore.io.execute(() -> goingDown(c, o));
    }

    /**
     * The box is about to be restarted or shut down at the app's own hand (BoxShell): stamped now, and waited
     * for (the caller is a worker thread), so that the next start reads an orderly restart, not a power cut -
     * the command line's `reboot` takes the box down without the system's shutdown, and so without its mark.
     * `kind`: "reboot" or "shutdown".
     */
    static void restartAsked(Context context, String kind) {
        final Context c = context.getApplicationContext();
        restartAskedEl = SystemClock.elapsedRealtime();
        restartKind = kind;
        lastWriteEl = restartAskedEl;
        final JSONObject o = now(c);
        try {
            JournalStore.io.submit(() -> goingDown(c, o)).get(3, TimeUnit.SECONDS);
        } catch (Throwable t) {
            Log.w(TAG, "The restart's stamp was not seen written: " + t.getMessage());
        }
    }

    /** The restart came back with an error: the box is not going down, and its next stamps must not say it did. */
    static void restartNotDone(Context context) {
        restartAskedEl = 0;
        restartKind = "";
        writeNow(context);
    }

    /** On `io`: the box goes down - a line still held for the clock is said now (without the hours), after the stamp. */
    private static void goingDown(Context c, JSONObject o) {
        JSONObject g = held;
        held = null;
        write(c, o);
        if (g == null) return;
        try {
            sayGap(c, g);
        } catch (Throwable t) {
            Log.w(TAG, "The held gap was not said: " + t.getMessage());
        }
    }

    private static void write(Context c, JSONObject o) {
        try {
            readPrevious(c);
            if (!JournalStore.unlocked(c)) return;
            // A line still held for the clock rides in the stamp, so that it outlives this process.
            if (held != null) o.put("held", held);
            lastStamp = o;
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
            try {
                // First what the process before held and did not live to say: it came before the stamp's own end.
                JSONObject before = heldBefore(c);
                if (before != null) {
                    if (before.has("toWall") || JournalStore.clockTrusted()) {
                        sayGap(c, before);
                    } else {
                        held = before;
                        heldSinceEl = before.optLong("heldSinceEl", SystemClock.elapsedRealtime());
                    }
                }
            } catch (Throwable t) {
                Log.w(TAG, "The line held before was not said: " + t.getMessage());
            }
            long exitAt = 0;
            try {
                exitAt = ExitReasons.scan(c);
            } catch (Throwable t) {
                Log.w(TAG, "Exit reasons not read: " + t.getMessage());
            }
            JSONObject gap = verdict(c, exitAt);
            if (gap != null) {
                // Only a boot before is measured by the wall clock: the app dying within this boot is measured by
                // the time since boot, and said without the hours when the clock is not known yet.
                if (JournalStore.clockTrusted() || !gap.optBoolean("newBoot")) {
                    sayGap(c, gap);
                } else {
                    heldSinceEl = SystemClock.elapsedRealtime();
                    held = gap.put("heldSinceEl", heldSinceEl);
                }
            }
            startLine(c);
        } catch (Throwable t) {
            Log.w(TAG, "The start was not read: " + t.getMessage());
        }
    }

    /**
     * A gap line the process before held for the clock and did not live to say (it rides in that process's
     * stamps), taken out of the stamp before the stamp itself is judged. Held in this boot: as it was. Held in
     * the boot before: it ended when that boot began, which only that boot's clock can tell, if it ever was set
     * (`toWall`, `toKnown`).
     */
    private static JSONObject heldBefore(Context c) throws Exception {
        JSONObject p = prev;
        if (p == null || held != null) return null;
        JSONObject g = p.optJSONObject("held");
        if (g == null) return null;
        JSONObject rest = new JSONObject(p.toString());
        rest.remove("held");
        prev = rest;
        if (JournalStore.bootKey(c).equals(p.optString("boot")) && p.optLong("el") <= SystemClock.elapsedRealtime()) return g;
        long tw = p.optLong("trustedWall"), te = p.optLong("trustedEl");
        return g.put("toWall", tw > 0 ? tw - te : p.optLong("wall") - p.optLong("el")).put("toKnown", tw > 0)
            .put("heldBoot", p.optString("boot"));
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
                // The stamp on the disk still carries the line: without it now, so the next start does not say it again.
                if (lastStamp != null) {
                    lastStamp.remove("held");
                    write(c, lastStamp);
                }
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
        String boot = JournalStore.bootKey(c);
        boolean newBoot = !boot.equals(p.optString("boot")) || el < p.optLong("el");
        if (newBoot) {
            // The stamp of the boot before stays on the disk until this boot's first stamp, so a process that died
            // in this boot before writing one leaves the next one this same verdict - and Android's newest exit is
            // then that death, in this boot, not how the boot before ended. What the first process of this boot
            // read is kept for the ones after it; an exit dated within this boot is never the boot before's.
            SharedPreferences prefs = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
            String savedBoot = prefs.getString("stamp_exit_boot", "");
            if (boot.equals(savedBoot)) {
                exitAt = prefs.getLong("stamp_exit_at", 0);
            } else {
                // The newest exit Android had when this boot began, kept as it was, for the boot after this one.
                long seen = exitAt;
                // The boot before saw this same exit (or a newer one) at its own start: it was the end of the boot
                // before that one, said in the line before (a power cut within a held line, with no exit of its
                // own recorded) - not how the boot before ended. By the boot key, not by a clock that may be wrong.
                if (exitAt > 0 && savedBoot.equals(p.optString("boot")) && exitAt <= prefs.getLong("stamp_exit_seen", 0)) exitAt = 0;
                prefs.edit().putString("stamp_exit_boot", boot).putLong("stamp_exit_at", exitAt).putLong("stamp_exit_seen", seen).apply();
            }
            // "Within this boot" only by a clock that is set: by one that is not, this boot seems to begin before
            // the boot before's exit (dated by that boot's right clock), and that exit would be lost. The first
            // process of a boot cannot see an exit of its own boot; the ones after it read the snapshot above.
            if (JournalStore.clockTrusted() && exitAt >= System.currentTimeMillis() - el) exitAt = 0;
        }
        JSONObject g = new JSONObject().put("prev", p).put("newBoot", newBoot).put("exitAt", exitAt);
        if (newBoot) {
            // A restart the app ran for the server, and the last stamp written within a while of it.
            long askedEl = p.optLong("restartAskedEl"), lastEl = p.optLong("el");
            boolean asked = askedEl > 0 && lastEl >= askedEl && lastEl - askedEl <= ASKED_MS;
            g.put("verdict", p.optLong("shutdownAt") != 0 || asked ? "reboot" : "power");
            if (asked) g.put("asked", p.optString("restartKind", "reboot"));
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
        // A line held in the boot before (heldBefore): its end is that boot's start, by that boot's clock.
        boolean stale = g.has("toWall");
        boolean clock = stale ? g.optBoolean("toKnown") : JournalStore.clockTrusted();
        boolean newBoot = g.optBoolean("newBoot");
        long from = prevWall(c, p);
        // The boot before had its clock known at some point: its stamps' times hold, whatever this clock says.
        boolean fromKnown = newBoot ? p.optLong("trustedWall") > 0 : clock;
        long to;
        String msg;
        String level = "warn";
        String noClock = stale ? " (השעה המדויקת לא ידועה, כי שעון הקופסה לא כוון אז)" : " (השעה המדויקת לא ידועה, כי שעון הקופסה עוד לא כוון)";
        JSONObject d = new JSONObject().put("verdict", verdict).put("prevBoot", p.optString("boot")).put("boot", JournalStore.bootKey(c));
        if (stale) d.put("saidLate", true).put("heldBoot", g.optString("heldBoot"));
        if ("svc".equals(verdict)) {
            BoxJournal.note(c, "info", "box-guard", "השומר של האפליקציה הופעל מחדש, והאפליקציה עצמה לא נסגרה", d, 0);
            return;
        }
        if (!"appdied".equals(verdict)) {
            to = stale ? g.optLong("toWall") : nowWall - nowEl; // the moment this boot (or the held one) began
            String up = clock ? " ועלתה שוב ב-" + JournalStore.hhmm(to) : " ועלתה שוב" + noClock;
            if ("reboot".equals(verdict)) {
                long sd = p.optLong("shutdownAt");
                if (sd > 0 && sd >= from - 120_000L) from = Math.max(from, sd);
                String asked = g.optString("asked", "");
                String how = asked.isEmpty() ? "הקופסה כובתה או הופעלה מחדש בצורה מסודרת"
                    : "shutdown".equals(asked) ? "הקופסה כובתה בפקודה מרחוק" : "הקופסה הופעלה מחדש בפקודה מרחוק";
                msg = how + (fromKnown ? " ב-" + JournalStore.hhmm(from) : "") + up
                    + (clock && fromKnown && to - from > 5 * 60_000L ? ", אחרי " + JournalStore.span(to - from) : "");
                d.put("userspace", p.optBoolean("shutdownUserspace", false));
                if (!asked.isEmpty()) d.put("asked", asked);
            } else {
                long exitAt = g.optLong("exitAt");
                // The app's main process ended after the last stamp and before this boot: it stopped first.
                boolean appStopped = exitAt > 0 && exitAt >= from - 5_000L && (!clock || exitAt <= to);
                boolean asleep = !p.optBoolean("inter", true);
                String why = " (כנראה הפסקת חשמל או שתקע החשמל נותק)";
                if (appStopped) {
                    // The shutdown's word reaches only a running app: with the app gone first, the missing mark says
                    // nothing of how the box went off - an orderly restart from the box's menu leaves none either.
                    String sign = fromKnown ? "הסימן האחרון שלה היה ב-" + JournalStore.hhmm(exitAt) : "הסימן האחרון שלה נרשם לפני כן";
                    msg = "הקופסה כבתה או הופעלה מחדש אחרי שהאפליקציה כבר הפסיקה לפעול (" + sign + ")" + up
                        + ". לא ידוע אם זה היה כיבוי מסודר או הפסקת חשמל, כי האפליקציה לא פעלה כשהקופסה כבתה";
                    // The darkness on the wall began then, whatever took the box down after it.
                    from = exitAt;
                    d.put("offKnown", false).put("orderUnknown", true).put("lastAliveAt", JournalStore.iso(exitAt)).put("lastAlive", "appStopped");
                } else if (asleep) {
                    level = "error";
                    String sign = fromKnown ? "הסימן האחרון שלה היה ב-" + JournalStore.hhmm(from) : "הסימן האחרון שלה נרשם לפני כן";
                    msg = "הקופסה כבתה בלי כיבוי מסודר" + why + up + ". מתי בדיוק היא כבתה לא ידוע: " + sign
                        + ", כשהקופסה כבר ישנה (המסך כבוי)";
                    d.put("offKnown", false).put("lastAliveAt", JournalStore.iso(from)).put("lastAlive", "asleep");
                } else {
                    level = "error";
                    msg = "הקופסה כבתה בלי כיבוי מסודר" + (fromKnown ? " בסביבות " + JournalStore.hhmm(from) : "") + why + up
                        + (clock && fromKnown ? ", אחרי " + JournalStore.span(to - from) : "");
                    d.put("offKnown", true);
                }
            }
        } else {
            to = nowWall - (nowEl - BoardApp.procStartEl);
            long exitAt = g.optLong("exitAt");
            long stampAt = from;
            // Android's own record of the exit is to the second; the stamp only to the minute.
            if (exitAt > 0 && exitAt >= from - 5_000L && exitAt <= to) from = exitAt;
            if (to - from < 90_000L) return; // an update or a quick restart: the exit line says it
            long asleep = g.optLong("asleepMs");
            // The sleep is counted from the last stamp. When the exit came well after it (stamps stop while the
            // processor sleeps), that sleep is not "of this time": it is said from the stamp instead.
            boolean moved = from - stampAt > 60_000L;
            String slept = asleep < 60_000L ? ""
                : moved ? "; מאז הסימן האחרון של האפליקציה" + (clock ? " ב-" + JournalStore.hhmm(stampAt) : "")
                    + " המעבד של הקופסה היה מורדם " + JournalStore.span(asleep)
                : "; " + JournalStore.span(asleep) + " מתוך הזמן הזה המעבד של הקופסה היה מורדם";
            // The same boot: both times come from this clock, so the length holds even when the hours do not.
            msg = (clock ? "האפליקציה הפסיקה לפעול בסביבות " + JournalStore.hhmm(from) + " ועלתה שוב ב-" + JournalStore.hhmm(to)
                    : "האפליקציה הפסיקה לפעול ועלתה שוב אחרי " + JournalStore.span(to - from) + noClock)
                + ", והקופסה עצמה לא כבתה" + slept;
            if (moved) d.put("asleepSinceStampMin", asleep / 60_000L).put("lastStampAt", JournalStore.iso(stampAt));
            else d.put("asleepMin", asleep / 60_000L);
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
        BoxEvidence.usage(c, from - 10 * 60_000L, oneClock ? (stale ? to + 10 * 60_000L : nowWall) : from + 24 * 60 * 60_000L);
        // The system's word on why it started is this boot's, not the held one's.
        if (newBoot && !stale) BoxEvidence.bootReason(c);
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
