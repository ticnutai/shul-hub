package com.ticnutai.bsr3synagogue.tv;

import android.app.ActivityManager;
import android.app.AppOpsManager;
import android.app.usage.UsageEvents;
import android.app.usage.UsageStatsManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What the box's own system says, read for the journal: why it slept and woke, why it started, how its
 * network stood, what its sleep settings are, and its own record of the screen and the apps in front.
 *
 * Most of this is only open to the box's command line (BoxShell: the box's debugging service, reached over
 * its own loopback), so it is read only where that was switched on, and sparingly: one connection and one
 * composite command per story, 20 seconds at most, at most one sleep story per 10 minutes and 40 stories a
 * day, on a thread of its own - never on the guard's tick, never on the journal's send. The system's own
 * record of use (UsageStatsManager) needs no command line once it was granted (KEEP_AWAKE grants it).
 *
 * Raw output goes into the line's details only; the message is said in the gabbai's words.
 */
final class BoxEvidence {

    private static final String TAG = "ShulHubTvEvidence";
    private static final int TIMEOUT_MS = 20_000;
    /**
     * The room "raw" has in a line's details, as the journal counts it (JSON-escaped UTF-8 bytes): the journal
     * keeps details to 3000 bytes (JournalStore.MAX_DETAILS) and cuts "raw" from its end beyond that, which would
     * drop the newest log lines clip keeps. 2200 leaves the story's other fields and the journal's own their room.
     */
    private static final int RAW_BYTES = 2_200;
    private static final int DAY_BUDGET = 40;
    private static final long SETTINGS_EVERY_MS = 6 * 60 * 60_000L;

    static final ExecutorService evidence = Executors.newSingleThreadExecutor(r -> new Thread(r, "box-evidence"));

    private static final Map<String, Long> lastRun = new HashMap<>();
    private static final Map<String, Integer> skipped = new HashMap<>();
    private static int dayCount = 0;
    private static String dayKey = "";
    private static int netToday = 0;
    private static volatile boolean noShellSleepSaid = false, noUsageSaid = false;
    private static volatile long settingsAt = 0;
    private static volatile long injectedWakeEl = 0;
    private static volatile boolean injectedWakeByApp = false;
    /** How long after a pressed KEYCODE_WAKEUP of our own a key wake is put down to it. */
    private static final long INJECTED_WAKE_MS = 20_000L;
    /** The command line's settings, read only through the shell (kept from the last read when a read fails). */
    private static final String[] SHELL_SETTINGS = { "attentiveTimeout", "sleepTimeout", "screensaver", "cecPowerControl", "vpnLockdown" };

    private BoxEvidence() {}

    /**
     * Just before KEYCODE_WAKEUP is pressed on the box's command line - by the app itself (BoardGuard) or by a
     * command from afar (BoxShell) - so the wake that follows is not told as someone at the remote.
     */
    static void injectedWake(boolean byApp) {
        injectedWakeByApp = byApp;
        injectedWakeEl = SystemClock.elapsedRealtime();
    }

    /* ------------------------------------------------------------- budget -- */

    /** A new day starts the day's budget and the network's count afresh. Only under the class lock. */
    private static void rollDay() {
        String today = new java.text.SimpleDateFormat("yyyyMMdd", Locale.US).format(new java.util.Date());
        if (!today.equals(dayKey)) {
            dayKey = today;
            dayCount = 0;
            netToday = 0;
        }
    }

    /** May a story of this kind run now? Counted against the day's budget; a skipped one is counted for the next. */
    private static synchronized boolean allow(String which, long minGapMs) {
        rollDay();
        long now = SystemClock.elapsedRealtime();
        Long last = lastRun.get(which);
        if ((last != null && now - last < minGapMs) || dayCount >= DAY_BUDGET) {
            Integer n = skipped.get(which);
            skipped.put(which, n == null ? 1 : n + 1);
            return false;
        }
        lastRun.put(which, now);
        dayCount += 1;
        return true;
    }

    /** A network snapshot: at most every 5 minutes and 12 a day, the day rolled over here too (no other story may run for days). */
    private static synchronized boolean allowNet() {
        rollDay();
        if (netToday >= 12) return false;
        if (!allow("net", 5 * 60_000L)) return false;
        netToday += 1;
        return true;
    }

    private static synchronized int takeSkipped(String which) {
        Integer n = skipped.remove(which);
        return n == null ? 0 : n;
    }

    /** The whole output (LoopbackAdb already caps it): read in full, clipped only where it is kept (clip). */
    private static String shell(Context c, String cmd) throws Exception {
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            return adb.shell(cmd, TIMEOUT_MS);
        }
    }

    /**
     * Raw output for a line's details: its head (the power fields, a third) and its tail (the newest log, the rest),
     * cut in the middle to RAW_BYTES as the journal counts them, so the journal never has to cut its end.
     */
    private static String clip(String raw) {
        if (raw == null) return null;
        int size = jsonBytes(raw);
        if (size <= RAW_BYTES) return raw;
        int keep = (int) ((long) raw.length() * RAW_BYTES / size);
        while (true) {
            int head = keep / 3;
            String out = raw.substring(0, head) + "\n...\n" + raw.substring(raw.length() - (keep - head));
            if (keep <= 0 || jsonBytes(out) <= RAW_BYTES) return out;
            keep = keep * 9 / 10;
        }
    }

    /** A string's size in a line's details: JSON-escaped (newlines, quotes, slashes) and in UTF-8 bytes. */
    private static int jsonBytes(String s) {
        return JSONObject.quote(s).getBytes(StandardCharsets.UTF_8).length;
    }

    private static void run(Runnable r) {
        try {
            evidence.execute(() -> {
                try {
                    r.run();
                } catch (Throwable t) {
                    Log.w(TAG, "Evidence not read: " + t.getMessage());
                }
            });
        } catch (Throwable ignored) {
            // The journal goes on without it.
        }
    }

    /* ------------------------------------------------------ sleep and wake -- */

    /** Android's word for why the box went to sleep, as a gabbai would say it. */
    static String sleepReasonHe(String raw) {
        String r = raw == null ? "" : raw.toLowerCase(Locale.US);
        if (r.contains("hdmi") || r.contains("cec")) return "הטלוויזיה כבתה ושלחה לקופסה פקודת כיבוי דרך כבל המסך";
        if (r.contains("power_button") || r.contains("power button") || r.contains("powerkey")) return "לחיצה על כפתור הכיבוי בשלט";
        if (r.contains("sleep_button")) return "כפתור השינה בשלט";
        if (r.contains("inattentive")) return "זמן רב בלי שימוש בשלט";
        if (r.contains("timeout")) return "טיימר כיבוי המסך של הקופסה";
        if (r.contains("application")) return "אפליקציה ביקשה להרדים את הקופסה";
        return "סיבה שהמערכת לא פירטה";
    }

    /** Android's word for why the box woke, as a gabbai would say it. */
    static String wakeReasonHe(String raw) {
        String r = raw == null ? "" : raw.toLowerCase(Locale.US);
        if (r.contains("hdmi") || r.contains("cec")) return "הטלוויזיה נדלקה ושלחה לקופסה פקודה דרך כבל המסך";
        if (r.contains("power_button") || r.contains("power button") || r.contains("powerkey")) return "לחיצה על כפתור ההדלקה בשלט";
        if (r.contains("application")) return "אפליקציה העירה את הקופסה (בדרך כלל האפליקציה של הלוח עצמה)";
        if (r.contains("plugged")) return "חיבור לחשמל";
        // A pressed KEYCODE_WAKEUP (the app's own, or a command from afar) reads the same: see wakeStory.
        if (r.contains("wake_key") || r.contains("key") || r.contains("gesture")) return KEY_WAKE_HE;
        return "סיבה שהמערכת לא פירטה";
    }

    private static final String KEY_WAKE_HE = "לחיצה על מקש בשלט, או לחיצה מדומה על השלט";

    /**
     * A key wake just after our own pressed KEYCODE_WAKEUP: whose it was, or "" when it was not ours. Measured from
     * the press to the screen coming on (screenOnEl), not to the end of the dump, which may wait behind other reads.
     */
    private static String injectedWakeHe(String raw, long screenOnEl) {
        if (!KEY_WAKE_HE.equals(wakeReasonHe(raw))) return "";
        long at = injectedWakeEl;
        if (at == 0 || at > screenOnEl || screenOnEl - at > INJECTED_WAKE_MS) return "";
        return injectedWakeByApp
            ? "האפליקציה של הלוח העירה אותה (לחיצה מדומה על השלט)"
            : "פקודה מרחוק העירה אותה (לחיצה מדומה על השלט)";
    }

    private static final String POWER_DUMP =
        "dumpsys power | grep -iE 'mWakefulness=|LastGlobalSleep|LastSleep|LastGlobalWake|LastWake|mIsPowered|mStayOn=|TimeoutSetting|mStayOnWhilePluggedInSetting' | head -24; "
        + "echo ---lps; dumpsys power | grep -i -A10 'low power standby' | head -12; ";
    private static final String HDMI_DUMP =
        "echo ---hdmi; dumpsys hdmi_control | grep -iE 'standby|image view on|active source|power status|power_control_mode' | tail -15; ";
    private static final String LOG_DUMP =
        "echo ---log; logcat -d -b system,events -v epoch -t 400 | grep -iE 'Going to sleep|Waking up|power_sleep_requested|screen_toggled|LowPowerStandby|hdmi|cec|am_kill|am_proc_died|am_low_memory' | tail -25";

    /** The value after '=' or ':' on the first dump line that names this field. */
    private static String field(String raw, String... names) {
        for (String line : raw.split("\n")) {
            String l = line.trim(), low = l.toLowerCase(Locale.US);
            for (String n : names) {
                if (!low.contains(n.toLowerCase(Locale.US))) continue;
                int eq = l.indexOf('=');
                if (eq < 0) eq = l.indexOf(':');
                if (eq < 0) continue;
                String v = l.substring(eq + 1).trim();
                int sp = v.indexOf(' ');
                if (sp > 0 && !n.toLowerCase(Locale.US).contains("reason")) v = v.substring(0, sp);
                if (!v.isEmpty() && !"null".equals(v)) return v;
            }
        }
        return "";
    }

    /** A dump line's "true"/"false" for exactly one of these keys (so mIsInteractive is not mIsActive), else null. */
    private static Boolean dumpFlag(String raw, String... keys) {
        for (String line : raw.split("\n")) {
            String low = line.trim().toLowerCase(Locale.US);
            for (String k : keys) {
                if (!low.startsWith(k + "=")) continue;
                String v = low.substring(k.length() + 1).trim();
                if (v.startsWith("true")) return Boolean.TRUE;
                if (v.startsWith("false")) return Boolean.FALSE;
            }
        }
        return null;
    }

    /**
     * Low power standby as the box's dump says it: switched on or not first, and whether it already acts only
     * beside it (at the screen going off it is on but not acting yet) - "פעילה" / "מופעלת (עוד לא נכנסה לפעולה)" /
     * "מופעלת" / "כבויה" / "" (not known).
     */
    private static String lpsActiveHe(String raw) {
        Boolean enabled = dumpFlag(raw, "misenabled", "menabled");
        Boolean active = dumpFlag(raw, "misactive");
        if (Boolean.FALSE.equals(enabled)) return "כבויה";
        if (Boolean.TRUE.equals(active)) return "פעילה";
        if (Boolean.TRUE.equals(enabled)) return Boolean.FALSE.equals(active) ? "מופעלת (עוד לא נכנסה לפעולה)" : "מופעלת";
        return "";
    }

    /** Is low power standby switched on, by its words above (acting means switched on)? */
    private static boolean lpsOn(String he) {
        return "פעילה".equals(he) || he.startsWith("מופעלת");
    }

    private static String lpsHe(Context c, String raw) {
        String fromDump = raw == null ? "" : lpsActiveHe(raw);
        if (!fromDump.isEmpty()) return fromDump;
        try {
            PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
            if (Build.VERSION.SDK_INT >= 33 && pm != null) return pm.isLowPowerStandbyEnabled() ? "מופעלת" : "כבויה";
        } catch (Throwable ignored) {
            // Not known.
        }
        return "לא ידוע";
    }

    /** At the screen going off: why, as the box's system says, read at once (in a moment it may be too deep asleep). */
    static void sleepStory(Context context, long atWall) {
        final Context c = context.getApplicationContext();
        if (!BoxShell.enabled(c)) {
            if (noShellSleepSaid) return;
            noShellSleepSaid = true;
            BoxJournal.note(c, "info", "box-sleep-reason", "סיבת השינה לא ידועה בקופסה הזאת (שורת הפקודה של הקופסה לא מופעלת)", null, 0);
            return;
        }
        if (!allow("sleep", 10 * 60_000L)) return;
        run(() -> {
            String raw;
            try {
                raw = shell(c, POWER_DUMP + HDMI_DUMP + LOG_DUMP);
            } catch (Throwable t) {
                BoxJournal.note(c, "info", "box-sleep-reason", "סיבת השינה לא ידועה: שורת הפקודה של הקופסה לא ענתה", JournalStore.jsonOf("error", String.valueOf(t.getMessage())), 0);
                return;
            }
            String reason = field(raw, "mLastGlobalSleepReason", "mLastSleepReason", "LastGlobalSleepReason", "LastSleepReason");
            if (reason.isEmpty()) {
                Matcher m = Pattern.compile("Going to sleep due to ([a-zA-Z_]+)").matcher(raw);
                String found = "";
                while (m.find()) found = m.group(1);
                reason = found;
            }
            String he = sleepReasonHe(reason);
            String lps = lpsHe(c, raw.contains("---lps") ? raw.substring(raw.indexOf("---lps"), raw.contains("---hdmi") ? raw.indexOf("---hdmi") : raw.length()) : "");
            int more = takeSkipped("sleep");
            try {
                // "lps" is switched on, as on every other line; whether it already acts goes beside it.
                JSONObject d = new JSONObject().put("reason", reason).put("reasonHe", he).put("lps", lpsOn(lps))
                    .put("lpsActive", "פעילה".equals(lps)).put("raw", clip(raw));
                if (more > 0) d.put("skippedBefore", more);
                BoxJournal.noteAt(c, "warn", "box-sleep-reason", "הקופסה נרדמה ב-" + JournalStore.hhmmss(atWall) + ". הסיבה לפי המערכת: " + he
                    + ". המתנה חסכונית: " + lps
                    + (more == 1 ? " (ולפני כן נרדמה עוד פעם אחת שלא נבדקה)" : more > 1 ? " (ולפני כן נרדמה עוד " + JournalStore.times(more) + " שלא נבדקו)" : ""),
                    d, JournalStore.PIN, atWall);
            } catch (Exception ignored) {
                // Nothing said.
            }
        });
    }

    /** At the screen coming on: why, as the box's system says. */
    static void wakeStory(Context context) {
        final Context c = context.getApplicationContext();
        if (!BoxShell.enabled(c) || !allow("wake", 10 * 60_000L)) return;
        // When the screen came on, before the dump and anything queued ahead of it.
        final long screenOnEl = SystemClock.elapsedRealtime();
        run(() -> {
            String raw;
            try {
                raw = shell(c, POWER_DUMP + HDMI_DUMP);
            } catch (Throwable t) {
                return;
            }
            String reason = field(raw, "mLastGlobalWakeReason", "mLastWakeReason", "LastGlobalWakeReason", "LastWakeReason");
            // A key wake right after our own KEYCODE_WAKEUP was no one at the remote.
            String ours = injectedWakeHe(reason, screenOnEl);
            String he = ours.isEmpty() ? wakeReasonHe(reason) : ours;
            try {
                BoxJournal.note(c, "info", "box-wake-reason", "הקופסה התעוררה. הסיבה לפי המערכת: " + he,
                    new JSONObject().put("reason", reason).put("reasonHe", he).put("injected", !ours.isEmpty()).put("raw", clip(raw)), 0);
            } catch (Exception ignored) {
                // Nothing said.
            }
        });
    }

    /** The system log's own events, from epoch-stamped lines, said briefly in words (newest last). */
    static String logStory(String raw, int max) {
        List<String> said = new ArrayList<>();
        for (String line : raw.split("\n")) {
            String l = line.trim();
            Matcher t = Pattern.compile("^(\\d{9,11})(?:\\.\\d+)?\\s").matcher(l);
            if (!t.find()) continue;
            long wall = Long.parseLong(t.group(1)) * 1000L;
            String low = l.toLowerCase(Locale.US);
            String what;
            if (low.contains("going to sleep")) {
                Matcher r = Pattern.compile("due to ([a-zA-Z_]+)").matcher(l);
                what = "המסך כבה" + (r.find() ? " (" + sleepReasonHe(r.group(1)) + ")" : "");
            } else if (low.contains("waking up")) {
                what = "המסך נדלק";
            } else if (low.contains("am_low_memory")) {
                what = "הזיכרון בקופסה נגמר";
            } else if (low.contains("am_kill") || low.contains("am_proc_died")) {
                what = "המערכת סגרה תוכנה" + (low.contains("bsr3synagogue") ? " (את האפליקציה של הלוח)" : "");
            } else if (low.contains("lowpowerstandby")) {
                what = "המתנה חסכונית" + (low.contains("true") ? " נכנסה לפעולה" : low.contains("false") ? " יצאה מפעולה" : " השתנתה");
            } else if (low.contains("hdmi") || low.contains("cec")) {
                what = "הודעה מהטלוויזיה דרך כבל המסך";
            } else {
                continue;
            }
            String s = JournalStore.hhmm(wall) + " " + what;
            if (said.isEmpty() || !said.get(said.size() - 1).equals(s)) said.add(s);
        }
        if (said.size() > max) said = said.subList(said.size() - max, said.size());
        return String.join("; ", said);
    }

    /** After the app did not run for a while (BoardGuard: a gap in its ticks): what the system logged meanwhile. */
    static void gapStory(Context context, long fromWall) {
        final Context c = context.getApplicationContext();
        if (!BoxShell.enabled(c) || !allow("gap", 10 * 60_000L)) return;
        run(() -> {
            String raw;
            try {
                raw = shell(c, "dumpsys power | grep -iE 'mWakefulness=|mIsActive=|mIsEnabled=|LastGlobalSleepReason|LastSleepReason' | head -10; " + LOG_DUMP);
            } catch (Throwable t) {
                return;
            }
            String story = logStory(raw, 8);
            try {
                BoxJournal.note(c, "info", "box-history", story.isEmpty()
                    ? "מערכת הקופסה לא רשמה דבר מיוחד סביב ההפסקה"
                    : "מה מערכת הקופסה רשמה סביב ההפסקה: " + story,
                    new JSONObject().put("from", JournalStore.iso(fromWall)).put("lps", lpsHe(c, raw)).put("raw", clip(raw)), 0);
            } catch (Exception ignored) {
                // Nothing said.
            }
        });
    }

    /* ---------------------------------------------------------------- boot -- */

    /** Why the box started, in the system's own word (only after a new boot, only where the command line is open). */
    static void bootReason(Context context) {
        final Context c = context.getApplicationContext();
        if (!BoxShell.enabled(c)) return;
        bootReasonTry(c, 0);
    }

    private static void bootReasonTry(Context c, int attempt) {
        run(() -> {
            String raw;
            try {
                raw = shell(c, "getprop sys.boot.reason; getprop sys.boot.reason.last; getprop persist.sys.boot.reason; getprop ro.boot.bootreason; getprop | grep -iE 'reboot_mode|boot_mode' | head -4");
            } catch (Throwable t) {
                // The debugging service may not listen yet this soon after a boot: once more, two minutes on.
                if (attempt == 0) {
                    new Handler(Looper.getMainLooper()).postDelayed(() -> bootReasonTry(c, 1), 120_000L);
                } else {
                    BoxJournal.note(c, "info", "box-start", "סיבת ההדלקה לא ידועה: שורת הפקודה של הקופסה לא זמינה אחרי ההדלקה",
                        JournalStore.jsonOf("error", String.valueOf(t.getMessage())), 0);
                }
                return;
            }
            String reason = "";
            for (String l : raw.split("\n")) {
                String v = l.trim();
                if (v.isEmpty()) continue;
                if (v.startsWith("[")) {
                    int at = v.lastIndexOf("[");
                    v = v.substring(at + 1).replace("]", "").trim();
                }
                if (!v.isEmpty()) {
                    reason = v;
                    break;
                }
            }
            String he = bootReasonHe(reason);
            try {
                BoxJournal.note(c, "info", "box-start", "סיבת ההדלקה לפי מערכת הקופסה: " + he,
                    new JSONObject().put("bootReason", reason).put("bootReasonHe", he).put("raw", clip(raw)), JournalStore.PIN);
            } catch (Exception ignored) {
                // Nothing said.
            }
        });
    }

    static String bootReasonHe(String raw) {
        String r = raw == null ? "" : raw.toLowerCase(Locale.US);
        if (r.contains("thermal")) return "כיבוי בגלל חום";
        if (r.contains("kernel_panic") || r.contains("panic")) return "קריסה של המערכת";
        if (r.contains("watchdog")) return "הפעלה מחדש אוטומטית אחרי תקיעה";
        if (r.startsWith("reboot") || r.contains("userrequested")) return "הפעלה מחדש שהתבקשה";
        if (r.startsWith("cold") || r.startsWith("hard") || r.contains("power_on") || r.contains("poweron")) return "הדלקה אחרי שהחשמל חזר";
        return "סיבה שהמערכת לא פירטה";
    }

    /* ------------------------------------------------------------- network -- */

    /** On a change of the network (NetWatch): how the box's own system sees its links, at most every 5 minutes and 12 a day. */
    static void netSnapshot(Context context, String why) {
        final Context c = context.getApplicationContext();
        if (!BoxShell.enabled(c) || !allowNet()) return;
        run(() -> {
            String raw;
            try {
                raw = shell(c, "for i in eth0 wlan0; do echo $i $(cat /sys/class/net/$i/operstate /sys/class/net/$i/carrier /sys/class/net/$i/carrier_changes 2>/dev/null); done; "
                    + "dumpsys connectivity | grep -iE 'Active default|lockdown|blocked' | head -8; "
                    + "dumpsys network_stack | grep -iE 'validat|probe|dns|portal' | tail -12; "
                    + "echo ---dns $(settings get global private_dns_mode); echo ---ts $(pidof com.tailscale.ipn); "
                    + "echo ---vpn $(settings get secure always_on_vpn_app) $(settings get secure always_on_vpn_lockdown)");
            } catch (Throwable t) {
                return;
            }
            List<String> parts = new ArrayList<>();
            for (String l : raw.split("\n")) {
                String[] w = l.trim().split("\\s+");
                if (w.length >= 2 && (w[0].equals("eth0") || w[0].equals("wlan0"))) {
                    String name = w[0].equals("eth0") ? "כבל הרשת" : "הרשת האלחוטית";
                    String state = w[1].equals("up") || (w.length >= 3 && w[2].equals("1")) ? "מחובר" : w[1].equals("down") ? "מנותק" : "לא ידוע";
                    parts.add(name + ": " + state);
                }
                if (l.startsWith("---ts")) parts.add(l.trim().length() > 5 ? "אפליקציית הרשת הפרטית רצה" : "אפליקציית הרשת הפרטית לא רצה");
            }
            try {
                BoxJournal.note(c, "info", "box-net-snapshot", "מצב הרשת לפי מערכת הקופסה" + (parts.isEmpty() ? ": לא ידוע" : ": " + String.join("; ", parts)),
                    new JSONObject().put("why", why).put("raw", clip(raw)), 0);
            } catch (Exception ignored) {
                // Nothing said.
            }
        });
    }

    /* ------------------------------------------------------------ settings -- */

    /** From the state tick: every 6 hours. Forced after KEEP_AWAKE, to see what it changed. */
    static void settingsMaybe(Context c) {
        long now = SystemClock.elapsedRealtime();
        if (settingsAt != 0 && now - settingsAt < SETTINGS_EVERY_MS) return;
        settings(c, false);
    }

    /** The box's sleep settings: a line only when they changed since last time (a hash kept on the box). */
    static void settings(Context context, boolean force) {
        final Context c = context.getApplicationContext();
        settingsAt = SystemClock.elapsedRealtime();
        run(() -> {
            JSONObject v = new JSONObject();
            List<String[]> items = new ArrayList<>(); // {key, words}
            try {
                PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
                ActivityManager am = (ActivityManager) c.getSystemService(Context.ACTIVITY_SERVICE);
                try {
                    int t = Settings.System.getInt(c.getContentResolver(), Settings.System.SCREEN_OFF_TIMEOUT, -2);
                    v.put("screenOffTimeout", t);
                    items.add(new String[] { "screenOffTimeout", "טיימר כיבוי המסך: " + timeoutHe(t) });
                } catch (Throwable ignored) { /* not readable */ }
                try {
                    int s = Settings.Global.getInt(c.getContentResolver(), Settings.Global.STAY_ON_WHILE_PLUGGED_IN, -2);
                    v.put("stayOn", s);
                    items.add(new String[] { "stayOn", "המסך נשאר דלוק כשהקופסה בחשמל: " + (s > 0 ? "כן" : s == 0 ? "לא" : "לא ידוע") });
                } catch (Throwable ignored) { /* not readable */ }
                if (Build.VERSION.SDK_INT >= 33 && pm != null) {
                    boolean lps = pm.isLowPowerStandbyEnabled();
                    v.put("lps", lps);
                    items.add(new String[] { "lps", "המתנה חסכונית: " + (lps ? "דלוקה" : "כבויה") });
                }
                if (Build.VERSION.SDK_INT >= 28) {
                    UsageStatsManager usm = (UsageStatsManager) c.getSystemService(Context.USAGE_STATS_SERVICE);
                    if (usm != null) {
                        int b = usm.getAppStandbyBucket();
                        v.put("bucket", b);
                        items.add(new String[] { "bucket", "דרגת הפעילות שהמערכת נתנה לאפליקציה: " + bucketHe(b) });
                    }
                    if (am != null) {
                        boolean r = am.isBackgroundRestricted();
                        v.put("bgRestricted", r);
                        items.add(new String[] { "bgRestricted", "האפליקציה מוגבלת כשהיא ברקע: " + (r ? "כן" : "לא") });
                    }
                }
                if (pm != null) {
                    boolean ign = pm.isIgnoringBatteryOptimizations(c.getPackageName());
                    v.put("batteryExempt", ign);
                    items.add(new String[] { "batteryExempt", "האפליקציה פטורה מחיסכון בחשמל: " + (ign ? "כן" : "לא") });
                }
                if (Build.VERSION.SDK_INT >= 29 && pm != null) v.put("thermal", pm.getCurrentThermalStatus());
            } catch (Throwable t) {
                Log.w(TAG, "Settings not read: " + t.getMessage());
            }
            String raw = "";
            boolean shellOk = false;
            boolean shellOn = BoxShell.enabled(c);
            if (shellOn) {
                try {
                    raw = shell(c, "echo a=$(settings get secure attentive_timeout); echo s=$(settings get secure sleep_timeout); "
                        + "echo d=$(settings get secure screensaver_enabled); echo l=$(settings get global low_power_standby_enabled); "
                        + "echo h=$(cmd hdmi_control cec_setting get power_control_mode 2>/dev/null); "
                        + "echo v=$(settings get secure always_on_vpn_lockdown)");
                    for (String l : raw.split("\n")) {
                        String t = l.trim();
                        if (t.length() < 2 || t.charAt(1) != '=') continue;
                        String val = t.substring(2).trim();
                        int sp = val.lastIndexOf(' ');
                        if (sp >= 0 && t.charAt(0) == 'h') val = val.substring(sp + 1);
                        switch (t.charAt(0)) {
                            case 'a': v.put("attentiveTimeout", val); items.add(new String[] { "attentiveTimeout", "טיימר זמן בלי שימוש בשלט: " + timeoutHe(val) }); break;
                            case 's': v.put("sleepTimeout", val); items.add(new String[] { "sleepTimeout", "טיימר השינה: " + timeoutHe(val) }); break;
                            case 'd': v.put("screensaver", val); items.add(new String[] { "screensaver", "שומר המסך: " + ("1".equals(val) ? "דלוק" : "0".equals(val) ? "כבוי" : "לא ידוע") }); break;
                            case 'h': v.put("cecPowerControl", val); items.add(new String[] { "cecPowerControl", "כבל המסך מעביר פקודות כיבוי: " + ("none".equals(val) ? "לא" : val.isEmpty() || "null".equals(val) ? "לא ידוע" : "כן") }); break;
                            case 'v': v.put("vpnLockdown", val); break;
                            default: break;
                        }
                    }
                    shellOk = true;
                } catch (Throwable t) {
                    Log.w(TAG, "Shell settings not read: " + t.getMessage());
                }
            }
            try {
                SharedPreferences prefs = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
                JSONObject before = new JSONObject(prefs.getString("settings_seen", "{}"));
                if (shellOn && !shellOk) {
                    // A failed read is no change: last time's values stand (not in `items`, so never a "changed" line),
                    // or the next good read would tell every one of them as changed.
                    for (String k : SHELL_SETTINGS) {
                        if (before.has(k)) v.put(k, before.opt(k));
                    }
                }
                String hash = String.valueOf(v.toString().hashCode());
                // Forced or not, a line only for a change: `force` only runs it outside the 6-hour round.
                if (hash.equals(prefs.getString("settings_hash", ""))) return;
                List<String> changed = new ArrayList<>();
                for (String[] it : items) {
                    if (before.length() == 0 || !String.valueOf(before.opt(it[0])).equals(String.valueOf(v.opt(it[0])))) changed.add(it[1]);
                }
                prefs.edit().putString("settings_hash", hash).putString("settings_seen", v.toString()).apply();
                if (!changed.isEmpty()) {
                    BoxJournal.note(c, "info", "box-settings", (before.length() == 0 ? "הגדרות הקופסה: " : "הגדרות הקופסה השתנו: ") + String.join("; ", changed),
                        new JSONObject().put("values", v).put("raw", clip(raw)), 0);
                }
                if ("1".equals(v.optString("vpnLockdown")) && !"1".equals(before.optString("vpnLockdown"))) {
                    BoxJournal.note(c, "warn", "box-settings", "שימו לב: הקופסה מוגדרת לחסום את כל האינטרנט כשהרשת הפרטית נופלת", null, 0);
                }
            } catch (Throwable t) {
                Log.w(TAG, "Settings not compared: " + t.getMessage());
            }
        });
    }

    private static String timeoutHe(Object raw) {
        long ms;
        try {
            ms = Long.parseLong(String.valueOf(raw).trim());
        } catch (Exception e) {
            return "לא ידוע";
        }
        if (ms < 0 || ms >= Integer.MAX_VALUE) return "כבוי";
        if (ms == 0) return "כבוי";
        return JournalStore.span(ms);
    }

    private static String bucketHe(int b) {
        if (b <= 5) return "פטורה";
        if (b <= 10) return "פעילה";
        if (b <= 20) return "בשימוש קבוע";
        if (b <= 30) return "בשימוש תכוף";
        if (b <= 40) return "נדירה";
        return "מוגבלת";
    }

    /* -------------------------------------------------- the system's record -- */

    /** A name a gabbai knows for an app (the package itself goes in the details only). */
    static String appName(String pkg) {
        String p = pkg == null ? "" : pkg.toLowerCase(Locale.US);
        if (p.contains("bsr3synagogue")) return "הלוח";
        if (p.contains("youtube")) return "אפליקציית הסרטונים";
        if (p.contains("settings")) return "ההגדרות של הקופסה";
        if (p.contains("vending")) return "החנות";
        if (p.contains("tailscale")) return "אפליקציית הרשת הפרטית";
        if (p.contains("dream") || p.contains("screensaver") || p.contains("backdrop")) return "שומר המסך";
        if (p.contains("systemui") || p.contains("permissioncontroller") || p.contains("vpndialogs")) return "חלון של המערכת";
        if (p.contains("netflix") || p.contains("amazon") || p.contains("disney")) return "אפליקציית סרטים";
        if (p.contains("launcher") || p.contains("tvlauncher") || p.contains("leanback")) return "מסך הבית של הקופסה";
        return "אפליקציה אחרת";
    }

    private static boolean usageAllowed(Context c) {
        try {
            AppOpsManager ops = (AppOpsManager) c.getSystemService(Context.APP_OPS_SERVICE);
            if (ops == null) return false;
            int mode = Build.VERSION.SDK_INT >= 29
                ? ops.unsafeCheckOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), c.getPackageName())
                : ops.checkOpNoThrow(AppOpsManager.OPSTR_GET_USAGE_STATS, android.os.Process.myUid(), c.getPackageName());
            return mode == AppOpsManager.MODE_ALLOWED;
        } catch (Throwable t) {
            return false;
        }
    }

    /** The app most recently in front, from the system's record (for a box without the command line). */
    static String frontFromUsage(Context c) {
        if (Build.VERSION.SDK_INT < 28 || !usageAllowed(c)) return "";
        try {
            UsageStatsManager usm = (UsageStatsManager) c.getSystemService(Context.USAGE_STATS_SERVICE);
            long now = System.currentTimeMillis();
            UsageEvents ev = usm.queryEvents(now - 5 * 60_000L, now);
            UsageEvents.Event e = new UsageEvents.Event();
            String pkg = "";
            while (ev.hasNextEvent()) {
                ev.getNextEvent(e);
                if (e.getEventType() == UsageEvents.Event.MOVE_TO_FOREGROUND) pkg = e.getPackageName();
            }
            return pkg == null ? "" : pkg;
        } catch (Throwable t) {
            return "";
        }
    }

    /** What is in front of the board: from the command line where it is open, else from the system's record. */
    static String whatIsInFront(Context c) {
        if (BoxShell.enabled(c)) {
            try {
                String raw = shell(c, "dumpsys activity activities | grep -m1 -E 'topResumedActivity|ResumedActivity'");
                Matcher m = Pattern.compile("([a-zA-Z0-9_.]+)/[a-zA-Z0-9_.$]+").matcher(raw);
                if (m.find()) return m.group(1);
            } catch (Throwable ignored) {
                // The system's record instead.
            }
        }
        return frontFromUsage(c);
    }

    /**
     * The system's own record of the box between two moments: the screen on and off, shutdown and start,
     * the app in front changing. At most 20 items, in words.
     */
    static void usage(Context context, long fromWall, long toWall) {
        final Context c = context.getApplicationContext();
        if (Build.VERSION.SDK_INT < 28) return;
        run(() -> {
            if (!usageAllowed(c)) {
                if (noUsageSaid) return;
                noUsageSaid = true;
                BoxJournal.note(c, "info", "box-history", "לאפליקציה אין הרשאה לקרוא את רישומי השימוש של הקופסה; צריך להפעיל מחדש את פקודות הקופסה", null, 0);
                return;
            }
            try {
                UsageStatsManager usm = (UsageStatsManager) c.getSystemService(Context.USAGE_STATS_SERVICE);
                UsageEvents ev = usm.queryEvents(fromWall, toWall);
                UsageEvents.Event e = new UsageEvents.Event();
                List<String> said = new ArrayList<>();
                JSONArray items = new JSONArray();
                String front = "";
                while (ev.hasNextEvent()) {
                    ev.getNextEvent(e);
                    int type = e.getEventType();
                    String what = null;
                    if (type == UsageEvents.Event.SCREEN_INTERACTIVE) what = "המסך נדלק";
                    else if (type == UsageEvents.Event.SCREEN_NON_INTERACTIVE) what = "המסך כבה";
                    else if (Build.VERSION.SDK_INT >= 29 && type == UsageEvents.Event.DEVICE_SHUTDOWN) what = "הקופסה נכבתה";
                    else if (Build.VERSION.SDK_INT >= 29 && type == UsageEvents.Event.DEVICE_STARTUP) what = "הקופסה עלתה";
                    else if (type == UsageEvents.Event.MOVE_TO_FOREGROUND) {
                        String pkg = e.getPackageName();
                        if (pkg == null || pkg.equals(front)) continue;
                        front = pkg;
                        // Not "נפתחה ...": the names are of every gender and number ("מסך הבית", "ההגדרות").
                        what = pkg.equals(c.getPackageName()) ? "הלוח חזר" : "על המסך: " + appName(pkg);
                    } else if (type == UsageEvents.Event.STANDBY_BUCKET_CHANGED && c.getPackageName().equals(e.getPackageName())) {
                        what = "המערכת שינתה את דרגת הפעילות של האפליקציה";
                    }
                    if (what == null) continue;
                    said.add(JournalStore.hhmm(e.getTimeStamp()) + " " + what);
                    items.put(new JSONObject().put("t", JournalStore.iso(e.getTimeStamp())).put("type", type).put("pkg", e.getPackageName()));
                }
                if (said.isEmpty()) return;
                if (said.size() > 20) {
                    said = said.subList(said.size() - 20, said.size());
                    JSONArray last = new JSONArray();
                    for (int i = Math.max(0, items.length() - 20); i < items.length(); i++) last.put(items.get(i));
                    items = last;
                }
                BoxJournal.note(c, "info", "box-history", "לפי רישומי הקופסה: " + String.join("; ", said), new JSONObject().put("items", items), 0);
            } catch (Throwable t) {
                Log.w(TAG, "Usage record not read: " + t.getMessage());
            }
        });
    }
}
