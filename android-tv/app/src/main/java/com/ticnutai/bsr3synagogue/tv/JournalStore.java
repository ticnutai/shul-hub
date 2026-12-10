package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.os.Build;
import android.os.Looper;
import android.os.SystemClock;
import android.os.UserManager;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStreamReader;
import java.io.RandomAccessFile;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Where the box's journal lives on the box, and how it reaches the server (BoxJournal writes the lines).
 *
 * 1.49-1.52 kept the journal as one JSON array that was rewritten whole on every line, on whatever
 * thread wrote the line (often the main one), deleted before the new copy was renamed in (a power cut in
 * between lost everything), read back as nothing at all after one torn byte, and sent 300 lines to a
 * server that takes 200 - then dropped all 300. The lines that mattered most (what happened just before
 * the box went dark) were the likeliest to be lost.
 *
 * So, here:
 *   - one line per line of a file (outbox.jsonl), appended on a thread of its own (`io`); the lines that
 *     are written just before the box may die (shutdown, gap, exit, sleep, crash) are synced to the disk
 *     before anything else is done; a rewrite goes to a side file that is synced and renamed over the old
 *     one, never deleted first; a torn last line is skipped, not the whole file;
 *   - every line carries an id the server keeps (tv_events.client_id), so a batch that was sent and whose
 *     answer was lost is sent again harmlessly - which is what makes "remove exactly what was sent, on a
 *     2xx that counts all of it" safe (a screen not paired yet is answered with fewer: its lines are kept);
 *   - at most 100 lines a call (the server takes 200), on a thread of its own (`net`), backing off when
 *     the server does not answer, and trying now and then even when Android says there is no internet -
 *     a network filter that breaks Android's check must not silence the one record of it;
 *   - a flood of the same line becomes one line and a counter; a box cut off for weeks keeps its pinned
 *     lines (starts, gaps, exits, errors) and drops the oldest ordinary ones first, and says so;
 *   - a box that came up without a clock (no network time yet) has its lines' times put right once the
 *     clock is known, from the moment since boot each line was written.
 */
final class JournalStore {

    private static final String TAG = "ShulHubTvJournal";
    /** Never trimmed before the ordinary lines are gone. */
    static final int PIN = 1;
    /** Written and synced to the disk before anything else: the box may be about to lose its power. */
    static final int SYNC = 2;
    /**
     * With `atWall`: the moment comes from another run of the box (a stamp of the boot before), not from this
     * run's clock - so the time since this boot cannot put it right. Kept as it is, or marked unsure.
     */
    static final int OTHER_BOOT = 4;

    static final String PREFS = "box_journal";
    private static final String OUTBOX = "outbox.jsonl";
    private static final String OLD_FILE = "box-journal.json";
    private static final int MAX_LINES = 1200, MAX_BYTES = 600_000, MAX_PINNED = 1500;
    private static final int MAX_MESSAGE = 400, MAX_DETAILS = 3000;
    private static final int BATCH_LINES = 100, BATCH_BYTES = 256 * 1024;
    /*
     * How many lines go in one request now. A request the server refuses as wrong (4xx) is not sent again as
     * it is - that would hold the whole journal back forever behind one bad line: it is halved until the bad
     * line goes alone, and a single line refused is let go of (with a line that says so). Grows back after
     * every request the server keeps. On the network thread only.
     */
    private static int batchMax = BATCH_LINES;
    private static int refused = 0;
    private static final long SEND_EVERY_MS = 30_000L, OFFLINE_TRY_MS = 5 * 60_000L;
    private static final long[] BACKOFF_MS = { 30_000L, 60_000L, 120_000L, 300_000L };
    private static final long REPEAT_MS = 10 * 60_000L, HOUR_MS = 60 * 60_000L;
    private static final int HOUR_CAP = 30;
    private static final long DAY_MS = 24 * 60 * 60_000L;

    /**
     * Kinds that tell why a board went dark: kept above everything else. Not the quarter-hour alarm: it fires
     * every 5-15 minutes all night on a sleeping box, and pinned it would skip the flood control and fill the
     * store on its own (the nightly restart's line, the one alarm line that must stay, is pinned by its writer).
     */
    static final Set<String> PINNED_KINDS = new HashSet<>(Arrays.asList(
        "box-start", "box-gap", "box-exit", "box-renderer", "box-cpu-sleep", "box-shutdown",
        "box-sleep-reason"));

    static final ExecutorService io = Executors.newSingleThreadExecutor(r -> new Thread(r, "box-journal-io"));
    static final ExecutorService net = Executors.newSingleThreadExecutor(r -> new Thread(r, "box-journal-net"));

    private static final class Entry {
        final JSONObject o;
        final String id, level;
        final boolean pin;
        final int size;

        Entry(JSONObject o) {
            this.o = o;
            id = o.optString("id", "");
            level = o.optString("level", "info");
            pin = o.optBoolean("pin", false) || "error".equals(level) || PINNED_KINDS.contains(o.optString("kind"));
            size = o.toString().getBytes(StandardCharsets.UTF_8).length + 1;
        }
    }

    /** A line repeated within REPEAT_MS of itself: counted, and said when it stops - or every REPEAT_MS while it goes on. */
    private static final class Repeat {
        long firstEl, lastEl, firstWall, lastWall;
        /** untrustedEl() of the first and the last copy: their times, to be put right once the clock is. */
        long firstAtEl = -1, lastAtEl = -1;
        int count;
        JSONObject last;
    }

    /* Touched on `io` only. */
    private static Context app;
    private static final ArrayList<Entry> lines = new ArrayList<>();
    private static boolean loaded = false;
    private static long bytes = 0;
    private static final HashMap<String, Repeat> repeats = new HashMap<>();
    private static long hourStartEl = 0;
    private static int hourCount = 0, hourDropped = 0;
    /** Lines let go of because the store was full (trimmed, or not kept at all): said once an hour, not per line. */
    private static int fullDropped = 0;

    /* Any thread. */
    private static final AtomicLong seq = new AtomicLong();
    private static final AtomicBoolean sending = new AtomicBoolean(false);
    private static volatile String bootKey;
    private static volatile boolean clockTrusted = false;
    private static volatile long trustedWall = 0, trustedEl = 0;
    private static volatile long nextSendEl = 0, offlineTriedEl = 0;
    private static volatile int failures = 0;
    private static volatile long lastOffset = Long.MIN_VALUE;

    private JournalStore() {}

    /* ------------------------------------------------------------ helpers -- */

    static String iso(long wall) {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date(wall));
    }

    static long parseIso(String s) {
        try {
            SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            f.setTimeZone(TimeZone.getTimeZone("UTC"));
            Date d = f.parse(s);
            return d == null ? 0 : d.getTime();
        } catch (Exception e) {
            return 0;
        }
    }

    /** "14:32", the box's own time of day (the gabbai reads the box's clock as the hall's). */
    static String hhmm(long wall) {
        return new SimpleDateFormat("HH:mm", Locale.US).format(new Date(wall));
    }

    static String hhmmss(long wall) {
        return new SimpleDateFormat("HH:mm:ss", Locale.US).format(new Date(wall));
    }

    /**
     * A length of time as a gabbai says it: "40 שניות", "14 דקות", "שעתיים ו-15 דקות", "13 שעות", "3 ימים ושעה אחת".
     * A zero second part is left out ("24 שעות", not "24 שעות ו-0 דקות" - the daily summary said that every day),
     * and one and two are said as words. The server says it the same way (tv_he_span).
     */
    static String span(long ms) {
        long s = Math.max(0, ms / 1000), m = s / 60;
        if (m < 2) return s == 1 ? "שנייה אחת" : s + " שניות";
        if (m < 120) return m + " דקות";
        if (m < 48 * 60) {
            long h = m / 60, r = m % 60;
            return (h == 2 ? "שעתיים" : h + " שעות") + (r == 0 ? "" : r == 1 ? " ודקה אחת" : " ו-" + r + " דקות");
        }
        long d = m / 1440, h = (m % 1440) / 60;
        return (d == 2 ? "יומיים" : d + " ימים") + (h == 0 ? "" : h == 1 ? " ושעה אחת" : h == 2 ? " ושעתיים" : " ו-" + h + " שעות");
    }

    /**
     * A count as a gabbai says it: "פעם אחת", "פעמיים", "3 פעמים" - never "1 פעמים". `one` is the
     * word for exactly one ("פעם אחת", "שורה אחת"), `two` the word for two or null ("פעמיים"), `many`
     * the plural noun said after the number ("פעמים", "שורות").
     */
    static String count(long n, String one, String two, String many) {
        if (n == 1) return one;
        if (n == 2 && two != null) return two;
        return n + " " + many;
    }

    /** How many times: "פעם אחת", "פעמיים", "5 פעמים". */
    static String times(long n) {
        return count(n, "פעם אחת", "פעמיים", "פעמים");
    }

    /** Is the box past the lock of its own storage (files and preferences are not there before)? */
    static boolean unlocked(Context c) {
        try {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.N) return true;
            UserManager um = (UserManager) c.getSystemService(Context.USER_SERVICE);
            return um == null || um.isUserUnlocked();
        } catch (Throwable t) {
            return true;
        }
    }

    /**
     * Which run of the box this is: Android's boot counter, or - where a box does not keep one - the
     * minute it was switched on. Read once per process: it cannot change while the process lives.
     */
    static String bootKey(Context c) {
        String k = bootKey;
        if (k != null) return k;
        int count = -1;
        try {
            count = Settings.Global.getInt(c.getContentResolver(), Settings.Global.BOOT_COUNT, -1);
        } catch (Throwable ignored) {
            // A box that does not say: the boot's wall time instead.
        }
        k = count >= 0 ? String.valueOf(count) : "t" + ((System.currentTimeMillis() - SystemClock.elapsedRealtime()) / 60_000L);
        bootKey = k;
        return k;
    }

    /** The boot counter as a number, or -1 where the box does not keep one. */
    static int bootCount(Context c) {
        String k = bootKey(c);
        try {
            return k.startsWith("t") ? -1 : Integer.parseInt(k);
        } catch (Exception e) {
            return -1;
        }
    }

    /**
     * 1 when the wall clock can be believed: it is past when this APK was built (less a day), or Android
     * has had the time from the network. 0 otherwise - a box after a power cut can come up in 1970 or in
     * the year its firmware was made, and lines written then carry that until it is put right.
     */
    static int clockState(long wall) {
        if (clockTrusted) return 1;
        boolean ok = wall >= BuildConfig.BUILD_TIME - DAY_MS;
        if (!ok && Build.VERSION.SDK_INT >= 33) {
            try {
                SystemClock.currentNetworkTimeClock().millis();
                ok = true;
            } catch (Throwable ignored) {
                // DateTimeException: no network time yet.
            }
        }
        if (ok) {
            clockTrusted = true;
            trustedWall = wall;
            trustedEl = SystemClock.elapsedRealtime();
        }
        return ok ? 1 : 0;
    }

    static boolean clockTrusted() {
        return clockState(System.currentTimeMillis()) == 1;
    }

    /** The latest moment the wall clock was known to be right, as {wall, elapsed}; {0, 0} when never in this process. */
    static long[] trustedMoment() {
        if (clockTrusted()) {
            trustedWall = System.currentTimeMillis();
            trustedEl = SystemClock.elapsedRealtime();
        }
        return new long[] { trustedWall, trustedEl };
    }

    /* --------------------------------------------------------------- lines -- */

    /**
     * A line's id: the boot, the process (the millisecond it started and its pid - two runs of one boot that
     * start in the same second, as in a crash loop at startup, must not repeat each other's ids: the server
     * keeps the first line of an id and skips the rest), and the line's number in that process.
     */
    private static String procKey(Context c) {
        return bootKey(c) + "." + BoardApp.procStartEl + "." + android.os.Process.myPid();
    }

    /**
     * One line: built here (cheap), kept on `io`. `atWall` 0 means now. With SYNC from a thread that may
     * wait, it waits (up to 3 seconds) until the line is on the disk.
     */
    static Future<?> note(Context context, String level, String kind, String message, JSONObject details, int flags, long atWall) {
        try {
            final Context c = context.getApplicationContext();
            if (app == null) app = c;
            long wall = System.currentTimeMillis(), el = SystemClock.elapsedRealtime();
            String msg = message == null ? "" : message;
            if (msg.length() > MAX_MESSAGE) msg = msg.substring(0, MAX_MESSAGE - 1) + "…";
            JSONObject d = details == null ? new JSONObject() : details;
            int clk = clockState(wall);
            if (atWall > 0 && clk == 0) {
                // `clk` is about this run's clock; a line about a past moment is only as good as the clock that
                // dated that moment. Android's record of an exit, or a stamp the boot before left, can be right
                // while this clock is not: such a time is kept, never moved to when the line was written.
                if (atWall >= BuildConfig.BUILD_TIME - DAY_MS) {
                    d.put("atAbs", true);
                    clk = 1;
                } else if ((flags & OTHER_BOOT) != 0) {
                    d.put("clockUnsure", true);
                } else {
                    // Dated by this same clock: how long before now it was holds, and puts it right later.
                    d.put("atEl", el - (wall - atWall));
                }
            } else if (atWall > 0 && atWall < BuildConfig.BUILD_TIME - DAY_MS) {
                // This clock is right now, but the past moment was dated by one that was not (before network time
                // set it): its time is kept as it came, and never passed off as a time that can be believed.
                d.put("clockUnsure", true);
            }
            d.put("source", "box").put("boot", bootKey(c)).put("el", el).put("up", SystemClock.uptimeMillis())
                .put("pid", android.os.Process.myPid()).put("ver", BuildConfig.VERSION_NAME).put("clk", clk);
            fitDetails(d);
            JSONObject line = new JSONObject()
                .put("id", procKey(c) + "." + seq.incrementAndGet())
                .put("at", iso(atWall > 0 ? atWall : wall))
                .put("level", level)
                .put("kind", kind)
                .put("message", msg)
                .put("details", d);
            if ((flags & PIN) != 0) line.put("pin", true);
            Log.i(TAG, kind + ": " + msg);
            final boolean sync = (flags & SYNC) != 0;
            Future<?> f = io.submit(() -> {
                try {
                    add(c, new Entry(line), sync);
                } catch (Throwable t) {
                    Log.w(TAG, "Could not keep the line: " + t.getMessage());
                }
            });
            // Waited for only where waiting is harmless: not on the main thread, and not on `io` itself (it would wait for itself).
            if (sync && Looper.myLooper() != Looper.getMainLooper() && !"box-journal-io".equals(Thread.currentThread().getName())) {
                try {
                    f.get(3, TimeUnit.SECONDS);
                } catch (Throwable ignored) {
                    // Kept as soon as the disk allows; nothing more to do here.
                }
            }
            return f;
        } catch (Throwable t) {
            Log.w(TAG, "Could not write the line: " + t.getMessage());
            return null;
        }
    }

    /** Details are cut on the box (the server keeps nothing of details over 4000 bytes): the raw dump goes first. */
    private static void fitDetails(JSONObject d) {
        try {
            int size = d.toString().getBytes(StandardCharsets.UTF_8).length;
            if (size <= MAX_DETAILS) return;
            String raw = d.optString("raw", null);
            if (raw != null) {
                int over = size - MAX_DETAILS + 16;
                d.put("raw", raw.length() > over ? raw.substring(0, Math.max(0, raw.length() - over)) + "…" : "");
                size = d.toString().getBytes(StandardCharsets.UTF_8).length;
            }
            while (size > MAX_DETAILS) {
                // The biggest of what is left, and never the line's own identity.
                String biggest = null;
                int most = 0;
                for (Iterator<String> it = d.keys(); it.hasNext(); ) {
                    String k = it.next();
                    if (k.equals("source") || k.equals("boot") || k.equals("el") || k.equals("clk") || k.equals("atEl") || k.equals("atAbs")) continue;
                    int n = String.valueOf(d.opt(k)).length();
                    if (n > most) {
                        most = n;
                        biggest = k;
                    }
                }
                if (biggest == null) break;
                d.remove(biggest);
                d.put("cut", true);
                size = d.toString().getBytes(StandardCharsets.UTF_8).length;
            }
        } catch (Throwable ignored) {
            // The server drops what does not fit; the message stays.
        }
    }

    /**
     * On `io`: flood control, then the line kept. Not for a SYNC line: it is written because the box may be
     * about to lose its power, and a line only counted in memory (or dropped over the hour's cap) is lost
     * with it - the sleep that came just before the dark is exactly the one that must be on the disk.
     */
    private static void add(Context c, Entry e, boolean sync) throws Exception {
        ensureLoaded(c);
        if (!e.pin && !sync) {
            JSONObject d = e.o.optJSONObject("details");
            long el = d == null ? SystemClock.elapsedRealtime() : d.optLong("el", SystemClock.elapsedRealtime());
            long wall = parseIso(e.o.optString("at"));
            String key = d != null && d.has("key") ? e.o.optString("kind") + "|" + d.optString("key")
                : e.o.optString("kind") + "|" + e.o.optString("message").replaceAll("[0-9]+", "#");
            long atEl = untrustedEl(d);
            Repeat r = repeats.get(key);
            if (r != null && el - r.lastEl < REPEAT_MS) {
                r.count += 1;
                r.lastEl = el;
                r.lastWall = wall;
                r.lastAtEl = atEl;
                r.last = e.o;
                if (el - r.firstEl < REPEAT_MS) return;
                // Going on for 10 minutes and more: said now with its count, and counted afresh - a line that
                // repeats every 9 minutes all night is not left unsaid until it stops (or until the power goes).
                closeRepeat(c, r);
                r.count = 0;
                r.firstEl = el;
                r.firstWall = wall;
                r.firstAtEl = atEl;
                return;
            }
            if (r != null) closeRepeat(c, r);
            Repeat fresh = new Repeat();
            fresh.firstEl = el;
            fresh.lastEl = el;
            fresh.firstWall = wall;
            fresh.lastWall = wall;
            fresh.firstAtEl = atEl;
            fresh.lastAtEl = atEl;
            fresh.last = e.o;
            repeats.put(key, fresh);
            rollHour(c, el);
            if (hourCount >= HOUR_CAP) {
                hourDropped += 1;
                return;
            }
            hourCount += 1;
        }
        store(c, e, sync);
    }

    private static void rollHour(Context c, long el) throws Exception {
        if (hourStartEl != 0 && el - hourStartEl < HOUR_MS) return;
        if (hourDropped > 0) {
            int n = hourDropped;
            hourDropped = 0;
            store(c, new Entry(build(c, "info", "box-trimmed",
                (n == 1 ? "בשעה האחרונה הייתה עוד שורה אחת פחות חשובה שלא נשמרה"
                    : "בשעה האחרונה היו עוד " + count(n, "שורה אחת", "שתי שורות", "שורות") + " פחות חשובות שלא נשמרו")
                    + ", כדי לא להציף את היומן",
                new JSONObject().put("dropped", n), false, 0)), false);
        }
        if (fullDropped > 0) {
            int n = fullDropped;
            fullDropped = 0;
            // Pinned, or a full store would turn it away at the door like the lines it counts (one an hour at most).
            store(c, new Entry(build(c, "warn", "box-trimmed",
                "הקופסה לא הצליחה לשלוח את היומן זמן רב והזיכרון שלו התמלא, ולכן "
                    + (n == 1 ? "שורה אחת ישנה או פחות חשובה נמחקה או לא נשמרה"
                        : count(n, "שורה אחת", "שתי שורות", "שורות") + " ישנות או פחות חשובות נמחקו או לא נשמרו"),
                new JSONObject().put("dropped", n).put("full", true), true, 0)), false);
        }
        hourStartEl = el;
        hourCount = 0;
    }

    private static void closeRepeat(Context c, Repeat r) throws Exception {
        if (r.count <= 0 || r.last == null) return;
        // The details of the line it repeats (which link, which way, the verdict - the editor reads them to say
        // why a board went dark), with the repeat on top; build() puts this line's own identity over the old one.
        JSONObject src = r.last.optJSONObject("details");
        JSONObject d = src == null ? new JSONObject() : new JSONObject(src.toString());
        d.remove("atEl");
        long firstWall = r.firstWall, lastWall = r.lastWall;
        if (clockTrusted()) {
            // The repeats were only counted in memory, so repairClock never saw their times: those dated while the
            // clock could not be believed are put right here, from their moment since boot (always this boot's).
            long now = System.currentTimeMillis(), nowEl = SystemClock.elapsedRealtime();
            if (r.firstAtEl >= 0) firstWall = now - (nowEl - r.firstAtEl);
            if (r.lastAtEl >= 0) lastWall = now - (nowEl - r.lastAtEl);
        } else if (r.lastAtEl >= 0) {
            // `atEl`: the last repeat's moment since boot, for a clock that is put right later (repairClock).
            d.put("atEl", r.lastAtEl);
        } else if (!d.optBoolean("clockUnsure", false)) {
            // Dated by a clock that was right then: nothing for repairClock to move.
            d.put("atAbs", true);
        }
        d.put("repeat", r.count).put("firstAt", iso(firstWall)).put("lastAt", iso(lastWall));
        store(c, new Entry(build(c, r.last.optString("level", "info"), r.last.optString("kind", "box-event"),
            r.last.optString("message") + " (חזר עוד " + times(r.count) + ", האחרונה ב-" + hhmm(lastWall) + ")", d, false, lastWall)), false);
    }

    /**
     * The moment since boot a line's time stands for, when the clock that dated it could not be believed (so it
     * can be put right later); -1 when its time is good as it is, or cannot be measured from this boot.
     */
    private static long untrustedEl(JSONObject d) {
        if (d == null || d.optInt("clk", 1) != 0 || d.optBoolean("clockUnsure", false) || d.optBoolean("atAbs", false)) return -1;
        return d.has("atEl") ? d.optLong("atEl", -1) : d.optLong("el", -1);
    }

    /** A line written by the store itself (on `io`). */
    private static JSONObject build(Context c, String level, String kind, String message, JSONObject details, boolean pin, long atWall) throws Exception {
        long wall = System.currentTimeMillis();
        JSONObject d = details == null ? new JSONObject() : details;
        d.put("source", "box").put("boot", bootKey(c)).put("el", SystemClock.elapsedRealtime()).put("up", SystemClock.uptimeMillis())
            .put("pid", android.os.Process.myPid()).put("ver", BuildConfig.VERSION_NAME).put("clk", clockState(wall));
        // A repeat's summary carries the details of the line it repeats, which may already be near the limit.
        fitDetails(d);
        JSONObject line = new JSONObject()
            .put("id", procKey(c) + "." + seq.incrementAndGet())
            .put("at", iso(atWall > 0 ? atWall : wall)).put("level", level).put("kind", kind).put("message", message).put("details", d);
        if (pin) line.put("pin", true);
        return line;
    }

    /** On `io`, from the send tick: repeats that stopped are said, and the hour's count rolled. */
    private static void sweep(Context c) throws Exception {
        long el = SystemClock.elapsedRealtime();
        for (Iterator<Map.Entry<String, Repeat>> it = repeats.entrySet().iterator(); it.hasNext(); ) {
            Repeat r = it.next().getValue();
            if (el - r.lastEl >= REPEAT_MS) {
                it.remove();
                closeRepeat(c, r);
            }
        }
        rollHour(c, el);
    }

    private static File outbox(Context c) {
        return new File(c.getFilesDir(), OUTBOX);
    }

    private static final int LINE_GOAL = MAX_LINES * 9 / 10, PINNED_LINE_GOAL = MAX_PINNED * 9 / 10;
    private static final long BYTE_GOAL = MAX_BYTES * 9L / 10, MAX_PINNED_BYTES = 2L * MAX_BYTES, PINNED_BYTE_GOAL = MAX_PINNED_BYTES * 9 / 10;

    private static void store(Context c, Entry e, boolean sync) throws Exception {
        if (!e.pin && (lines.size() >= MAX_LINES || bytes + e.size > MAX_BYTES) && pinnedOverGoal()) {
            // Full, and the pinned lines alone are over the 90% goal: dropping ordinary lines could not make room
            // that lasts, so a new ordinary line is let go of here - before it is written, never by rewriting the
            // whole file for each one.
            fullDropped += 1;
            return;
        }
        lines.add(e);
        bytes += e.size;
        if (loaded) {
            try (FileOutputStream out = new FileOutputStream(outbox(c), true)) {
                out.write((e.o.toString() + "\n").getBytes(StandardCharsets.UTF_8));
                if (sync) out.getFD().sync();
            }
        }
        trim(c);
    }

    /** The pinned lines alone are past the goal an ordinary trim brings the store down to. */
    private static boolean pinnedOverGoal() {
        int n = 0;
        long b = 0;
        for (Entry x : lines) {
            if (!x.pin) continue;
            n += 1;
            b += x.size;
        }
        return n > LINE_GOAL || b > BYTE_GOAL;
    }

    /**
     * Over the cap: the oldest ordinary lines go first, then the oldest warnings, down to 90% - only when
     * that gets there (store() turns ordinary lines away while the pinned ones alone fill the store). Pinned
     * lines go, oldest first, only past MAX_PINNED, and then down to 90% of that. So a full box rewrites its
     * file once per tenth of the cap, never for every new line; what was let go of is said once an hour.
     */
    private static void trim(Context c) throws Exception {
        if (lines.size() <= MAX_LINES && bytes <= MAX_BYTES) return;
        int dropped = 0;
        if (!pinnedOverGoal()) {
            for (String level : new String[] { "info", "warn" }) {
                for (Iterator<Entry> it = lines.iterator(); it.hasNext() && (lines.size() > LINE_GOAL || bytes > BYTE_GOAL); ) {
                    Entry e = it.next();
                    if (e.pin || !level.equals(e.level)) continue;
                    it.remove();
                    bytes -= e.size;
                    dropped += 1;
                }
            }
        }
        if (lines.size() > MAX_PINNED || bytes > MAX_PINNED_BYTES) {
            // Every ordinary line first, then the oldest pinned ones.
            for (Iterator<Entry> it = lines.iterator(); it.hasNext() && (lines.size() > PINNED_LINE_GOAL || bytes > PINNED_BYTE_GOAL); ) {
                Entry e = it.next();
                if (e.pin) continue;
                it.remove();
                bytes -= e.size;
                dropped += 1;
            }
            for (Iterator<Entry> it = lines.iterator(); it.hasNext() && (lines.size() > PINNED_LINE_GOAL || bytes > PINNED_BYTE_GOAL); ) {
                Entry e = it.next();
                it.remove();
                bytes -= e.size;
                dropped += 1;
            }
        }
        if (dropped == 0) return;
        fullDropped += dropped;
        rewrite(c);
    }

    /** The whole file again: to a side file, synced, renamed over the old one (never deleted first). */
    private static void rewrite(Context c) {
        if (!loaded) return;
        try {
            File target = outbox(c), part = new File(target.getPath() + ".part");
            try (FileOutputStream out = new FileOutputStream(part)) {
                StringBuilder all = new StringBuilder();
                for (Entry e : lines) all.append(e.o.toString()).append('\n');
                out.write(all.toString().getBytes(StandardCharsets.UTF_8));
                out.getFD().sync();
            }
            if (!part.renameTo(target)) Log.w(TAG, "Could not replace the journal file");
        } catch (Throwable t) {
            Log.w(TAG, "Could not rewrite the journal: " + t.getMessage());
        }
    }

    /**
     * On `io`: the file read once - when the box's storage is unlocked (lines written before that, at a
     * locked boot, are kept in memory and added to the file then). The journal of 1.49-1.52 is carried over.
     */
    private static void ensureLoaded(Context c) {
        if (loaded || !unlocked(c)) return;
        ArrayList<Entry> early = new ArrayList<>(lines);
        lines.clear();
        bytes = 0;
        boolean carried = false, torn = false;
        try {
            File old = new File(c.getFilesDir(), OLD_FILE);
            if (old.exists()) {
                JSONArray arr = new JSONArray(read(old));
                for (int i = 0; i < arr.length(); i++) {
                    JSONObject o = arr.optJSONObject(i);
                    if (o == null) continue;
                    if (!o.has("id")) o.put("id", "old." + procKey(c) + "." + i);
                    Entry e = new Entry(o);
                    lines.add(e);
                    bytes += e.size;
                }
                carried = true;
            }
        } catch (Throwable t) {
            Log.w(TAG, "The old journal could not be read: " + t.getMessage());
        }
        try {
            File target = outbox(c), part = new File(target.getPath() + ".part");
            // A rewrite cut by the power between the sync and the rename: the side file is the newer copy.
            if (!target.exists() && part.exists()) //noinspection ResultOfMethodCallIgnored
                part.renameTo(target);
            if (target.exists()) {
                // A file that does not end with a line's end was cut in the middle of a line (or ends in the zero
                // bytes a power cut can leave): the next line appended would join that piece and be lost with it.
                long length = target.length();
                if (length > 0) {
                    try (RandomAccessFile tail = new RandomAccessFile(target, "r")) {
                        tail.seek(length - 1);
                        if (tail.read() != '\n') torn = true;
                    } catch (Throwable ignored) {
                        // Not known: the lines are read all the same.
                    }
                }
                try (BufferedReader in = new BufferedReader(new InputStreamReader(new FileInputStream(target), StandardCharsets.UTF_8))) {
                    String s;
                    while ((s = in.readLine()) != null) {
                        if (s.trim().isEmpty()) continue;
                        try {
                            Entry e = new Entry(new JSONObject(s));
                            lines.add(e);
                            bytes += e.size;
                        } catch (Exception cut) {
                            // A line cut by the power: that one is lost, not the rest.
                            torn = true;
                        }
                    }
                }
            }
        } catch (Throwable t) {
            Log.w(TAG, "The journal could not be read: " + t.getMessage());
        }
        for (Entry e : early) {
            lines.add(e);
            bytes += e.size;
        }
        loaded = true;
        // Rewritten from what was read: also when a piece of a torn line is left in the file, so that the
        // first line of this run starts on a line of its own.
        if (carried || torn || !early.isEmpty()) rewrite(c);
        if (carried) //noinspection ResultOfMethodCallIgnored
            new File(c.getFilesDir(), OLD_FILE).delete();
    }

    static String read(File f) throws Exception {
        byte[] data = new byte[(int) f.length()];
        try (FileInputStream in = new FileInputStream(f)) {
            int at = 0;
            while (at < data.length) {
                int n = in.read(data, at, data.length - at);
                if (n < 0) break;
                at += n;
            }
        }
        return new String(data, StandardCharsets.UTF_8);
    }

    /* --------------------------------------------------------------- clock -- */

    /**
     * On `io`: lines written while the clock could not be believed get their time from the moment since
     * boot they were written - for this boot from the clock now, for the boot before from the last moment
     * that boot's clock was known right (BoxStamp). Without one they are marked as unsure.
     */
    private static boolean repairClock(Context c) {
        if (!clockTrusted()) return false;
        boolean changed = false;
        long nowWall = System.currentTimeMillis(), nowEl = SystemClock.elapsedRealtime();
        String boot = bootKey(c);
        JSONObject prev = BoxStamp.previous();
        for (int i = 0; i < lines.size(); i++) {
            Entry e = lines.get(i);
            JSONObject d = e.o.optJSONObject("details");
            if (d == null || d.optInt("clk", 1) != 0 || d.optBoolean("clockUnsure", false) || d.optBoolean("atAbs", false)) continue;
            try {
                // A line about a past moment carries that moment since boot (atEl); the rest were dated when written (el).
                boolean past = d.has("atEl");
                long el = past ? d.optLong("atEl", -1) : d.optLong("el", -1);
                long at = 0;
                if (boot.equals(d.optString("boot")) && el >= 0 && el <= nowEl) {
                    at = nowWall - (nowEl - el);
                } else if (past && el < 0) {
                    // Before the boot that wrote it: nothing to measure it from.
                    at = 0;
                } else if (prev != null && prev.optString("boot").equals(d.optString("boot")) && prev.optLong("trustedWall") > 0) {
                    at = prev.optLong("trustedWall") + (el - prev.optLong("trustedEl"));
                }
                if (at > 0) {
                    e.o.put("at", iso(at));
                    d.put("clk", 2);
                } else {
                    d.put("clockUnsure", true);
                }
                changed = true;
            } catch (Exception ignored) {
                // Left as it was.
            }
        }
        if (changed) rewrite(c);
        return changed;
    }

    /**
     * The box's clock was set (ACTION_TIME_CHANGED): a jump of more than 5 minutes is said, and the times put right.
     * True when it jumped, or when there was nothing yet to measure it from (the caller arms its alarms again).
     */
    static boolean timeChanged(Context context) {
        final Context c = context.getApplicationContext();
        long offset = System.currentTimeMillis() - SystemClock.elapsedRealtime();
        long before = lastOffset;
        lastOffset = offset;
        if (before == Long.MIN_VALUE) return true;
        long jump = offset - before;
        if (Math.abs(jump) <= 5 * 60_000L) return false;
        clockTrusted = false;
        clockState(System.currentTimeMillis());
        io.execute(() -> {
            try {
                ensureLoaded(c);
                repairClock(c);
            } catch (Throwable ignored) {
                // The times stay as they were.
            }
        });
        // Only the time each line is listed at is put right: an hour written inside an earlier line's text stays as it was.
        BoxJournal.note(c, "info", "box-clock", "שעון הקופסה כוון מחדש (קפץ ב-" + span(Math.abs(jump)) + (jump < 0 ? " אחורה" : "")
            + "); השעה שבה מופיעות ביומן שורות שנרשמו לפני שהשעון כוון תוקנה, אבל שעות שכתובות בתוך הטקסט שלהן לא תוקנו",
            jsonOf("jumpMs", jump), 0);
        return true;
    }

    /** Where the wall clock stands against the time since boot, kept so that a jump can be seen (from the guard's tick). */
    static void watchClock() {
        if (lastOffset == Long.MIN_VALUE) lastOffset = System.currentTimeMillis() - SystemClock.elapsedRealtime();
    }

    static JSONObject jsonOf(String key, Object value) {
        try {
            return new JSONObject().put(key, value);
        } catch (Exception e) {
            return new JSONObject();
        }
    }

    /* ----------------------------------------------------------------- send -- */

    /** From the guard's tick: sends what is kept when it is time, off the main thread. */
    static void tick(Context context) {
        long now = SystemClock.elapsedRealtime();
        if (now < nextSendEl) return;
        if (!sending.compareAndSet(false, true)) return;
        final Context c = context.getApplicationContext();
        nextSendEl = now + SEND_EVERY_MS;
        net.execute(() -> {
            try {
                sendOnce(c);
            } catch (Throwable t) {
                Log.w(TAG, "The journal was not sent (kept for later): " + t.getMessage());
            } finally {
                sending.set(false);
            }
        });
    }

    private static void sendOnce(Context c) throws Exception {
        long now = SystemClock.elapsedRealtime();
        String[] who = BoxShell.identity(c);
        Future<Object[]> f = io.submit(() -> {
            ensureLoaded(c);
            sweep(c);
            if (lines.isEmpty()) return null;
            repairClock(c);
            List<String> ids = new ArrayList<>();
            StringBuilder arr = new StringBuilder("[");
            int size = 2;
            for (Entry e : lines) {
                if (ids.size() >= batchMax || (size + e.size > BATCH_BYTES && !ids.isEmpty())) break;
                JSONObject o = new JSONObject(e.o.toString());
                o.remove("pin");
                if (!ids.isEmpty()) arr.append(',');
                arr.append(o.toString());
                ids.add(e.id);
                size += e.size;
            }
            arr.append(']');
            return new Object[] { ids, arr.toString(), lines.size() };
        });
        Object[] batch = f.get(20, TimeUnit.SECONDS);
        if (batch == null || who == null) return;
        // Android says there is no internet: tried all the same, now and then - its check may be what is broken.
        if (!OfflineStore.online(c)) {
            if (offlineTriedEl != 0 && now - offlineTriedEl < OFFLINE_TRY_MS) return;
            offlineTriedEl = now;
        }
        @SuppressWarnings("unchecked") List<String> ids = (List<String>) batch[0];
        String body = "{\"p_device_id\":" + JSONObject.quote(who[2]) + ",\"p_secret\":" + JSONObject.quote(who[3]) + ",\"p_events\":" + batch[1] + "}";
        String answer;
        try {
            answer = BoxShell.post("journal", who[0] + "/rest/v1/rpc/tv_log", who[1], body);
        } catch (NetWatch.HttpError e) {
            if (e.status >= 400 && e.status < 500) {
                // The server refused this request as wrong: never the same request again.
                failures = 0;
                if (ids.size() > 1) {
                    batchMax = Math.max(1, ids.size() / 2);
                    nextSendEl = SystemClock.elapsedRealtime() + 2_000L;
                    Log.w(TAG, "The server refused a batch of " + ids.size() + " lines: trying " + batchMax + " at a time");
                    return;
                }
                final String bad = ids.get(0);
                refused += 1;
                io.execute(() -> {
                    try {
                        for (Iterator<Entry> it = lines.iterator(); it.hasNext(); ) {
                            Entry x = it.next();
                            if (bad.equals(x.id)) {
                                it.remove();
                                bytes -= x.size;
                                rewrite(c);
                                break;
                            }
                        }
                    } catch (Throwable t) {
                        Log.w(TAG, "Could not let go of the refused line: " + t.getMessage());
                    }
                });
                nextSendEl = SystemClock.elapsedRealtime() + 2_000L;
                Log.w(TAG, "The server refused one line of the journal, let go of it: " + e.getMessage());
                return;
            }
            failures += 1;
            nextSendEl = SystemClock.elapsedRealtime() + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1];
            throw e;
        } catch (Exception e) {
            failures += 1;
            nextSendEl = SystemClock.elapsedRealtime() + BACKOFF_MS[Math.min(failures, BACKOFF_MS.length) - 1];
            throw e;
        }
        failures = 0;
        batchMax = Math.min(BATCH_LINES, batchMax * 2);
        if (refused > 0) {
            int n = refused;
            refused = 0;
            try {
                BoxJournal.note(c, "warn", "box-journal", "השרת דחה " + JournalStore.count(n, "שורה אחת", "שתי שורות", "שורות") + " מיומן הקופסה, " + (n == 1 ? "והיא נמחקה" : "והן נמחקו") + " כדי שהיומן ימשיך להישלח",
                    new JSONObject().put("refused", n), 0);
            } catch (Throwable ignored) {
                // Only a note.
            }
        }
        if (accepted(answer, ids.size()) < ids.size()) {
            // The server answered, and kept fewer lines than were sent: a screen the gabbai has not paired yet (tv_log
            // keeps none of the box's lines until then). Kept here, not let go of as if sent, and tried again in a
            // few minutes; the store's caps still bound what waits. A line it did keep is skipped when sent again.
            nextSendEl = SystemClock.elapsedRealtime() + OFFLINE_TRY_MS;
            Log.i(TAG, "The server did not keep the journal (screen not paired yet?): kept for later");
            return;
        }
        final Set<String> sent = new HashSet<>(ids);
        io.execute(() -> {
            try {
                int before = lines.size();
                for (Iterator<Entry> it = lines.iterator(); it.hasNext(); ) {
                    Entry e = it.next();
                    if (sent.contains(e.id)) {
                        it.remove();
                        bytes -= e.size;
                    }
                }
                if (lines.size() != before) rewrite(c);
            } catch (Throwable t) {
                Log.w(TAG, "Could not let go of the sent lines: " + t.getMessage());
            }
        });
        // More waiting: the next batch soon, not in half a minute.
        if ((int) batch[2] > ids.size()) nextSendEl = SystemClock.elapsedRealtime() + 2_000L;
    }

    /**
     * How many lines tv_log says it handled (its answer is that number; a line sent before counts too). An
     * answer that is not a number is taken as all of them, as before: an unknown answer must not hold the
     * journal back forever.
     */
    private static int accepted(String answer, int sent) {
        try {
            return Integer.parseInt(answer == null ? "" : answer.trim());
        } catch (Exception e) {
            return sent;
        }
    }

    /** Starts the store with the process (BoardApp): reads what is kept, on `io`. */
    static void init(Context context) {
        final Context c = context.getApplicationContext();
        app = c;
        io.execute(() -> {
            try {
                ensureLoaded(c);
            } catch (Throwable t) {
                Log.w(TAG, "Could not start the journal: " + t.getMessage());
            }
        });
    }
}
