package com.ticnutai.bsr3synagogue.tv;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.content.pm.ResolveInfo;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Log;

/**
 * Brings the board back to the front when something else takes the screen.
 *
 * What happened (אפי קפיטל, 9.12.2026): at 11:24 somebody pressed the remote's
 * YouTube button, and the synagogue's wall showed YouTube's welcome screen for
 * hours. Nothing had failed - the board was running, behind it. Keepalive saw
 * a board that exists and did nothing; the page's own watchdogs were paused
 * with the page; and from outside the building there is no way to the box at
 * all. The gabbai: "if it is reset it is meant to come back at once".
 *
 * So, on a box whose home screen is the board (`tv-control.mjs kiosk` - a
 * display that shows nothing else), this service looks every few seconds
 * whether the board is in front, and when it has not been for a short while
 * it opens it over whatever is there. It is a foreground service because that
 * is what keeps the process from being frozen or taken while another app is on
 * the screen - which is exactly when it has to act.
 *
 * On a box that is NOT set so, the TV's own home screen is the owner's choice
 * and this does nothing at all.
 *
 * A person who does need the box's own screens (the Wi-Fi settings, typed with
 * the remote) asks for a pause: from the board's menu (NativeBridge), or over
 * ADB -
 *   adb shell am broadcast -n com.ticnutai.bsr3synagogue.tv/.GuardPause \
 *     -a com.ticnutai.bsr3synagogue.tv.GUARD_PAUSE --ei minutes 30
 * The pause ends by itself: a board that somebody forgot to give back comes
 * back.
 *
 * Opening an activity from the background needs "display over other apps",
 * as the boot receiver does: node scripts/tv-control.mjs autostart
 */
public class BoardGuard extends Service {

    private static final String TAG = "ShulHubTvGuard";
    private static final String CHANNEL = "board-guard";
    private static final int NOTE_ID = 4201;
    private static final String PREFS = "board_guard";
    private static final String PAUSE_UNTIL = "pause_until";
    private static final String PAUSE_UNTIL_EL = "pause_until_el";
    private static final String PAUSE_BOOT = "pause_boot";
    private static final long TICK_MS = 5_000L;
    /** Away this long before it is brought back: a system dialog flickers past in less. */
    private static final long GRACE_MS = 10_000L;
    private static final long HOME_CHECK_MS = 60_000L;
    static final int MAX_PAUSE_MINUTES = 120;

    /** Boards started and not stopped: more than none means the board is what the screen shows. */
    private static volatile int started = 0;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long awaySince = 0;
    /** Said once: the board held back after its page's crashes; the box's "allow the key?" question left in front. */
    private boolean backoffSaid = false, allowQuestionSaid = false;
    private long homeCheckedAt = 0;
    private boolean home = false;
    /** The box asleep: since when, when it was last told to wake, and how many times. */
    private long asleepSince = 0;
    private long wokeAt = 0;
    private int wakeTries = 0;
    /** Keeps the box's processor (and so its network) up while it shows nothing but the board. */
    private android.os.PowerManager.WakeLock cpu;

    /*
     * "Our code did not run" (the black box, 1.53). The tick is posted on the main thread's clock, which
     * stops while the processor sleeps: a tick that comes a minute or more late says the app did not run
     * in between - and the two clocks say why: time since boot counts a sleeping processor, uptime does
     * not. Each quarter-hour alarm wakes the processor for a moment, so a dark night is a string of gaps;
     * they are one episode (one line at its start, one summary at its end), not one line each.
     */
    private long lastTickEl = 0, lastTickUp = 0;
    /** When the guard last ran, in time since boot (Keepalive asks: did the guard run inside the alarm's window?). */
    static volatile long lastTickAt = 0;
    private int epGaps = 0;
    private long epStartWall = 0, epEndWall = 0, epLastGapEndEl = 0, epSleptMs = 0, epCalmSinceEl = 0;
    /** The sleep episode the wake attempts belong to (stayAwake), and what has been said about them. */
    static volatile long wakeEpisodeEl = 0;
    private static long wakeSaidEpisode = -1;
    private static String wakeSaid = "";
    private static volatile long lockCutEl = 0;
    private static volatile int heatSaid = 0;
    private Object thermalListener;

    static void boardStarted() { started += 1; }
    static void boardStopped() { started = Math.max(0, started - 1); }
    static boolean boardInFront() { return started > 0; }

    /** Starts the guard; safe to call often. Never the reason the board does not start. */
    static void start(Context context) {
        try {
            Intent intent = new Intent(context, BoardGuard.class);
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
        } catch (Exception e) {
            Log.w(TAG, "Could not start the guard: " + e.getMessage());
        }
    }

    /** The board's screens are let be for so many minutes (0 ends a pause). */
    static void pause(Context context, int minutes) {
        int m = Math.max(0, Math.min(MAX_PAUSE_MINUTES, minutes));
        // Kept by the time since boot as well: the wall clock of a box that came up without one jumps when it
        // is set from the network - right while somebody is setting up its Wi-Fi under this very pause.
        prefs(context).edit()
            .putLong(PAUSE_UNTIL, m == 0 ? 0 : System.currentTimeMillis() + m * 60_000L)
            .putLong(PAUSE_UNTIL_EL, m == 0 ? 0 : SystemClock.elapsedRealtime() + m * 60_000L)
            .putString(PAUSE_BOOT, m == 0 ? "" : JournalStore.bootKey(context))
            .apply();
        Log.i(TAG, m == 0 ? "Pause ended" : "Paused for " + m + " minutes");
        BoxJournal.note(context, "info", "box-guard", m == 0 ? "ההשהיה של השומר הסתיימה"
            : "השומר הושהה " + (m <= 2 ? "ל" : "ל-") + JournalStore.count(m, "דקה אחת", "שתי דקות", "דקות") + " (תחזוקה)");
    }

    static boolean paused(Context context) {
        SharedPreferences p = prefs(context);
        long max = MAX_PAUSE_MINUTES * 60_000L;
        long untilEl = p.getLong(PAUSE_UNTIL_EL, 0);
        if (untilEl > 0 && JournalStore.bootKey(context).equals(p.getString(PAUSE_BOOT, ""))) {
            // The same run of the box: the time since boot, which no setting of the clock moves.
            long el = SystemClock.elapsedRealtime();
            return untilEl > el && untilEl - el <= max;
        }
        long until = p.getLong(PAUSE_UNTIL, 0);
        long now = System.currentTimeMillis();
        // A clock set back must not leave the guard asleep for a year.
        return until > now && until - now <= max;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static final String TAILSCALE = "com.tailscale.ipn";
    private static long privateNetworkAskedAt = 0;

    /**
     * The private network the box is reached through from anywhere (Tailscale), kept up. On the Xiaomi box
     * (17.12.2026) it did not come back after a restart: it starts before the Wi-Fi is there and does not try
     * again, and the box was out of reach from outside the building. So, once a minute with the home check, when
     * the box has no tunnel of its own and Tailscale is installed, it is asked to connect - its own documented
     * intent, the one a person would send by hand. Asked at most every five minutes; a box without it is untouched.
     */
    static void keepPrivateNetworkUp(Context context) {
        try {
            long now = SystemClock.elapsedRealtime();
            if (privateNetworkAskedAt != 0 && now - privateNetworkAskedAt < 5 * 60_000L) return;
            java.util.Enumeration<java.net.NetworkInterface> all = java.net.NetworkInterface.getNetworkInterfaces();
            while (all != null && all.hasMoreElements()) {
                java.net.NetworkInterface n = all.nextElement();
                if (n.getName().startsWith("tun") && n.isUp()) return;
            }
            context.getPackageManager().getPackageInfo(TAILSCALE, 0);
            privateNetworkAskedAt = now;
            context.sendBroadcast(new Intent("com.tailscale.ipn.CONNECT_VPN").setClassName(TAILSCALE, TAILSCALE + ".IPNReceiver"));
            Log.i(TAG, "Private network was down: asked Tailscale to connect");
        } catch (PackageManager.NameNotFoundException notInstalled) {
            // no private network on this box
        } catch (Exception e) {
            Log.w(TAG, "Private network check failed", e);
        }
    }

    /** Is the board this box's home screen (kiosk)? Only then is the screen the board's alone. */
    static boolean isHomeScreen(Context context) {
        // The home role first: on Google TV (the Xiaomi box, 17.12.2026) the system's own home (launcherx) has to stay
        // switched on - with it off the box never gets past its starting animation - and it wins the plain HOME
        // lookup below even though the board holds the role (tv-control.mjs kiosk). The role is the owner's choice.
        try {
            if (android.os.Build.VERSION.SDK_INT >= 29) {
                android.app.role.RoleManager roles = context.getSystemService(android.app.role.RoleManager.class);
                if (roles != null && roles.isRoleAvailable(android.app.role.RoleManager.ROLE_HOME)
                        && roles.isRoleHeld(android.app.role.RoleManager.ROLE_HOME)) return true;
            }
        } catch (Exception ignored) {
            // fall through to the lookup
        }
        try {
            Intent homeIntent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            ResolveInfo r = context.getPackageManager().resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
            return r != null && r.activityInfo != null && context.getPackageName().equals(r.activityInfo.packageName);
        } catch (Exception e) {
            return false;
        }
    }

    /** Opens the board over whatever is on the screen; false when it did not even ask (holding back, or an error). */
    static boolean bringBoard(Context context, String why) {
        try {
            // The board's page crashed again and again: it is let be for a while, or the guard would restart the loop (MainActivity).
            if (MainActivity.rendererBackingOff(context)) {
                Log.i(TAG, "Board not brought back (" + why + "): its page keeps crashing, waiting");
                return false;
            }
            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            context.startActivity(launch);
            Log.i(TAG, "Board brought back to the front: " + why);
            return true;
        } catch (Exception e) {
            Log.w(TAG, "Could not bring the board back: " + e.getMessage());
            return false;
        }
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            // Each part on its own: none of the journal's readers may stop the tick, or the board coming back.
            try {
                watchGaps();
            } catch (Throwable t) {
                Log.w(TAG, "Gap watch failed: " + t.getMessage());
            }
            try {
                // Commands for the box itself, from anywhere - whether the board is in front or not (BoxShell).
                BoxShell.tick(BoardGuard.this);
            } catch (Throwable t) {
                Log.w(TAG, "Box commands tick failed: " + t.getMessage());
            }
            try {
                // And what happens to the box, sent to the screen's log (BoxJournal), with the stamp and the minute's state.
                BoxJournal.tick(BoardGuard.this);
                BoxStamp.tick(BoardGuard.this);
                BoxState.tick(BoardGuard.this);
            } catch (Throwable t) {
                Log.w(TAG, "Journal tick failed: " + t.getMessage());
            }
            try {
                // And the Wi-Fi switched on when the cable has no internet (NetFailover).
                NetFailover.tick(BoardGuard.this);
            } catch (Throwable t) {
                Log.w(TAG, "Failover tick failed: " + t.getMessage());
            }
            try {
                // And a disk-on-key with a network file connects the box to that Wi-Fi (UsbWifi).
                UsbWifi.tick(BoardGuard.this);
                // And the synagogue's Wi-Fi put back by the box itself when it is without the internet (NetRescue).
                NetRescue.tick(BoardGuard.this);
            } catch (Throwable t) {
                Log.w(TAG, "Disk-on-key tick failed: " + t.getMessage());
            }
            try {
                look();
            } catch (Throwable t) {
                Log.w(TAG, "Guard tick failed: " + t.getMessage());
            }
            handler.postDelayed(this, TICK_MS);
        }
    };

    private boolean interactive() {
        android.os.PowerManager power = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
        return power == null || power.isInteractive();
    }

    /** Was the app's run broken since the last tick - and if so, by a sleeping processor or by the app itself standing still? */
    private void watchGaps() {
        long el = SystemClock.elapsedRealtime(), up = SystemClock.uptimeMillis();
        long dEl = el - lastTickEl, dUp = up - lastTickUp;
        boolean first = lastTickEl == 0;
        lastTickEl = el;
        lastTickUp = up;
        lastTickAt = el;
        if (first) return;
        long nowWall = System.currentTimeMillis();
        if (dEl > 60_000L) {
            long gapStartWall = nowWall - dEl;
            if (dEl - dUp > dEl / 2) cpuSlept(el, dEl, dUp, gapStartWall, nowWall);
            else if (dUp > 20_000L) {
                BoxJournal.noteAt(this, "warn", "box-freeze", "האפליקציה הייתה תקועה " + JournalStore.span(dUp) + " בזמן שהקופסה הייתה ערה",
                    JournalStore.jsonOf("stuckMs", dUp), 0, gapStartWall);
            }
            return;
        }
        if (epGaps == 0) return;
        // The episode is over once the app has run 5 minutes on end with the screen on - or 20 minutes without another gap.
        if (!interactive()) epCalmSinceEl = 0;
        else if (epCalmSinceEl == 0) epCalmSinceEl = el;
        if ((epCalmSinceEl != 0 && el - epCalmSinceEl >= 5 * 60_000L) || el - epLastGapEndEl > 20 * 60_000L) closeEpisode();
    }

    private void cpuSlept(long el, long dEl, long dUp, long gapStartWall, long nowWall) {
        if (epGaps > 0 && (el - dEl) - epLastGapEndEl > 20 * 60_000L) closeEpisode();
        if (epGaps == 0) {
            epStartWall = gapStartWall;
            epSleptMs = 0;
            boolean held = cpu != null && cpu.isHeld();
            org.json.JSONObject d = new org.json.JSONObject();
            try {
                d.put("gapMs", dEl).put("sleptMs", dEl - dUp).put("held", held).put("lockCut", lockCutEl != 0);
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                if (Build.VERSION.SDK_INT >= 33 && pm != null) d.put("lps", pm.isLowPowerStandbyEnabled());
            } catch (Exception ignored) { /* the message is enough */ }
            BoxJournal.noteAt(this, "warn", "box-cpu-sleep", "האפליקציה הפסיקה לרוץ ב-" + JournalStore.hhmm(gapStartWall) + ": המעבד של הקופסה הורדם"
                + (held ? ", אף שהאפליקציה ביקשה שיישאר ער" : ""), d, JournalStore.PIN | JournalStore.SYNC, gapStartWall);
            BoxState.beforeSilence(this, gapStartWall, nowWall);
            BoxEvidence.gapStory(this, gapStartWall);
        }
        epGaps += 1;
        epSleptMs += Math.max(0, dEl - dUp);
        epLastGapEndEl = el;
        epEndWall = nowWall;
        epCalmSinceEl = 0;
    }

    private void closeEpisode() {
        if (epGaps == 0) return;
        int wakes = epGaps - 1;
        long from = epStartWall, to = epEndWall;
        org.json.JSONObject d = new org.json.JSONObject();
        try {
            d.put("from", JournalStore.iso(from)).put("to", JournalStore.iso(to)).put("gaps", epGaps).put("sleptMs", epSleptMs);
        } catch (Exception ignored) { /* the message is enough */ }
        BoxJournal.noteAt(this, "info", "box-cpu-sleep", "המעבד של הקופסה היה מורדם מ-" + JournalStore.hhmm(from) + " עד " + JournalStore.hhmm(to)
            + " (" + JournalStore.span(to - from) + ")" + (wakes > 0 ? ". בזמן הזה הקופסה התעוררה לרגע " + JournalStore.times(wakes) + " ונרדמה שוב מיד" : ""),
            d, JournalStore.PIN, to);
        BoxEvidence.gapStory(this, from);
        BoxEvidence.usage(this, from - 10 * 60_000L, System.currentTimeMillis());
        epGaps = 0;
        epSleptMs = 0;
        epCalmSinceEl = 0;
    }

    private void look() {
        long now = SystemClock.elapsedRealtime();
        // First, and whatever is on the screen: whether this box shows only the board - and if so its
        // processor is kept up, so that a screen that goes dark does not take the network with it.
        if (homeCheckedAt == 0 || now - homeCheckedAt > HOME_CHECK_MS) {
            home = isHomeScreen(this);
            homeCheckedAt = now;
            holdCpu(home);
            keepPrivateNetworkUp(this);
        }
        // Once the question's window is over, a later one is said again - whatever is in front meanwhile.
        if (!LoopbackAdb.askingToAllow()) allowQuestionSaid = false;
        if (boardInFront()) {
            awaySince = 0;
            asleepSince = 0;
            wakeTries = 0;
            backoffSaid = false;
            return;
        }
        // Asleep, nothing is in front of anything: the board is "not in front" only because the screen
        // is off, and asking for it over and over did nothing but fill the log. A box that shows only
        // the board is not meant to sleep at all, so it is woken instead (stayAwake).
        android.os.PowerManager power = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
        if (power != null && !power.isInteractive()) {
            awaySince = 0;
            if (home && !paused(this)) stayAwake(now);
            return;
        }
        asleepSince = 0;
        wakeTries = 0;
        if (!home || paused(this)) {
            awaySince = 0;
            return;
        }
        // The box asks on its screen whether to allow the board's key (BoxShell, LoopbackAdb): left in front
        // for a while - the board over it would hide the one question that opens the box's command line.
        if (LoopbackAdb.askingToAllow()) {
            if (!allowQuestionSaid) {
                allowQuestionSaid = true;
                BoxJournal.note(this, "info", "box-guard", "השומר לא מחזיר את הלוח למסך עד 3 דקות, כדי שאפשר יהיה לאשר בקופסה את המפתח של הלוח");
            }
            awaySince = 0;
            return;
        }
        if (awaySince == 0) {
            awaySince = now;
            BoxJournal.boardCovered(this);
            return;
        }
        if (now - awaySince < GRACE_MS) return;
        long away = (now - awaySince) / 1000;
        if (bringBoard(this, "something else was on the screen for " + away + "s")) {
            backoffSaid = false;
            BoxJournal.note(this, "info", "box-guard", "השומר החזיר את הלוח למסך אחרי " + away + " שניות");
        } else if (!backoffSaid && MainActivity.rendererBackingOff(this)) {
            // Not asked at all: said once, not as a board brought back every ten seconds.
            backoffSaid = true;
            BoxJournal.note(this, "warn", "box-guard", "על המסך מוצג משהו אחר, והשומר לא מחזיר את הלוח כי הדף של הלוח קרס שוב ושוב; הוא יחזיר אותו כשתסתיים ההמתנה");
        }
        // Asked, not seen: if Android refused it, ask again after another while.
        awaySince = now;
    }

    /**
     * A box that shows only the board does not sleep (the gabbai of אפי קפיטל, 9.12.2026: "why not
     * cancel the sleep altogether"). Both boxes went dark every afternoon - the remote's power button,
     * the TV switched off at the other end of the cable, or Android's own timer - and a sleeping box
     * shows a black wall and, a little later, cannot be reached by anything at all until the night's
     * alarm. Whatever put it to sleep, it is woken: one look later (so that the journal has read the
     * reason first), and again every little while for as long as it stays asleep. A pause of the guard
     * (somebody setting the box up) lets it sleep.
     */
    private void stayAwake(long now) {
        if (asleepSince == 0) {
            asleepSince = now;
            wakeEpisodeEl = now;
            return;
        }
        long wait = wakeTries < 6 ? 10_000L : 60_000L;
        if (wokeAt != 0 && now - wokeAt < wait) return;
        wokeAt = now;
        wakeTries += 1;
        if (wakeTries == 1) BoxJournal.note(this, "warn", "box-guard", "הקופסה נרדמה, והאפליקציה מעירה אותה");
        if (wakeTries == 7) BoxJournal.note(this, "error", "box-guard", "האפליקציה לא מצליחה להעיר את הקופסה; היא ממשיכה לנסות פעם בדקה");
        wake(this);
    }

    /**
     * Wakes the box and puts the board in front: by the app's own means first, and - if the screen is
     * still off two seconds later - through the box's command line where that is open to it. Which of
     * them worked is written down (the first success, the first failure, and any change, per sleep).
     */
    static void wake(Context context) {
        final Context c = context.getApplicationContext();
        final android.os.PowerManager power = (android.os.PowerManager) c.getSystemService(Context.POWER_SERVICE);
        try {
            if (power != null) {
                @SuppressWarnings("deprecation")
                android.os.PowerManager.WakeLock lock = power.newWakeLock(
                    android.os.PowerManager.SCREEN_BRIGHT_WAKE_LOCK | android.os.PowerManager.ACQUIRE_CAUSES_WAKEUP, "shul:wake");
                lock.acquire(5_000L);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not wake the box by the app's own means: " + e.getMessage());
        }
        new Thread(() -> {
            String how = "";
            boolean shell = BoxShell.enabled(c);
            try {
                Thread.sleep(2_000L);
                if (power == null || power.isInteractive()) {
                    how = "app";
                } else if (shell) {
                    try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                        BoxEvidence.injectedWake(true);
                        adb.shell("input keyevent KEYCODE_WAKEUP", 10_000);
                    } catch (Exception e) {
                        Log.w(TAG, "Could not wake the box through its command line: " + e.getMessage());
                    }
                    Thread.sleep(3_000L);
                    if (power.isInteractive()) how = "shell";
                }
            } catch (Throwable ignored) {
                // Said as not woken; the board is asked for all the same.
            }
            try {
                wakeResult(c, how, shell);
            } catch (Throwable ignored) { /* the board comes first */ }
            bringBoard(c, "the box was asleep");
        }, "box-wake").start();
    }

    private static synchronized void wakeResult(Context c, String how, boolean shell) {
        long episode = wakeEpisodeEl;
        if (episode != wakeSaidEpisode) {
            wakeSaidEpisode = episode;
            wakeSaid = "";
        }
        String outcome = how.isEmpty() ? "fail" : "ok";
        if (outcome.equals(wakeSaid)) return;
        wakeSaid = outcome;
        org.json.JSONObject d = new org.json.JSONObject();
        try {
            d.put("how", how).put("shell", shell);
        } catch (Exception ignored) { /* the message is enough */ }
        if (!how.isEmpty()) {
            long took = episode > 0 ? SystemClock.elapsedRealtime() - episode : 0;
            BoxJournal.note(c, "info", "box-wake-try", "האפליקציה הצליחה להעיר את הקופסה" + (took > 0 ? " אחרי " + JournalStore.span(took) : "")
                + ("shell".equals(how) ? " (בעזרת לחיצה מדומה על השלט)" : " (בכוחות עצמה)"), d, 0);
        } else {
            // Low power standby is named only where it is on: on a box without it the cause is elsewhere
            // (the TV, the cable, a command that did not reach the box), and naming it would point the wrong way.
            boolean lps = false;
            try {
                android.os.PowerManager pm = (android.os.PowerManager) c.getSystemService(Context.POWER_SERVICE);
                lps = Build.VERSION.SDK_INT >= 33 && pm != null && pm.isLowPowerStandbyEnabled();
                d.put("lps", lps);
            } catch (Throwable ignored) { /* said without it */ }
            BoxJournal.note(c, "warn", "box-wake-try", shell
                ? "האפליקציה ניסתה להעיר את הקופסה בשתי הדרכים, והקופסה לא התעוררה" + (lps ? " (כנראה בגלל המתנה החסכונית)" : "")
                : "האפליקציה ניסתה להעיר את הקופסה, והקופסה לא התעוררה (שורת הפקודה של הקופסה לא מופעלת)", d, 0);
        }
    }

    /** Android cut (or gave back) the app's hold on the processor: what low power standby does with the screen off. */
    private static void lockState(Context c, boolean enabled) {
        long el = SystemClock.elapsedRealtime();
        if (!enabled) {
            if (lockCutEl != 0) return;
            lockCutEl = el;
            BoxJournal.note(c, "warn", "box-power", "ב-" + JournalStore.hhmm(System.currentTimeMillis()) + " המערכת ביטלה את הבקשה של האפליקציה להשאיר את המעבד ער",
                JournalStore.jsonOf("wakeLock", false), JournalStore.PIN);
        } else {
            if (lockCutEl == 0) return;
            long since = lockCutEl;
            lockCutEl = 0;
            BoxJournal.note(c, "info", "box-power", "המערכת החזירה את הבקשה של האפליקציה להשאיר את המעבד ער ב-" + JournalStore.hhmm(System.currentTimeMillis())
                + ", אחרי " + JournalStore.span(el - since), JournalStore.jsonOf("wakeLock", true), 0);
        }
    }

    /** The box's temperature: a line from "moderate" up, and one on the way back down. */
    private static void heat(Context c, int status) {
        if (status >= android.os.PowerManager.THERMAL_STATUS_MODERATE && status > heatSaid) {
            heatSaid = status;
            BoxJournal.note(c, "warn", "box-heat", "הקופסה מתחממת (דרגה " + status + " מתוך 6)", JournalStore.jsonOf("thermal", status), 0);
        } else if (status < android.os.PowerManager.THERMAL_STATUS_MODERATE && heatSaid >= android.os.PowerManager.THERMAL_STATUS_MODERATE) {
            heatSaid = status;
            BoxJournal.note(c, "info", "box-heat", "החום של הקופסה חזר לרגיל", JournalStore.jsonOf("thermal", status), 0);
        }
    }

    /** The processor held awake on a box that shows only the board, let go on any other. */
    private void holdCpu(boolean want) {
        try {
            if (want && (cpu == null || !cpu.isHeld())) {
                android.os.PowerManager power = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                if (power == null) return;
                cpu = power.newWakeLock(android.os.PowerManager.PARTIAL_WAKE_LOCK, "shul:board");
                cpu.setReferenceCounted(false);
                cpu.acquire();
                // The direct witness of "the system ignored our request to keep the processor up" (Android 13+).
                if (Build.VERSION.SDK_INT >= 33) {
                    try {
                        final Context c = getApplicationContext();
                        cpu.setStateListener(JournalStore.io, enabled -> {
                            try {
                                lockState(c, enabled);
                            } catch (Throwable ignored) { /* the hold itself is unaffected */ }
                        });
                    } catch (Throwable t) {
                        Log.w(TAG, "No wake lock witness: " + t.getMessage());
                    }
                }
            } else if (!want && cpu != null && cpu.isHeld()) {
                cpu.release();
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not hold the box awake: " + e.getMessage());
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationManager manager = getSystemService(NotificationManager.class);
                if (manager != null) {
                    manager.createNotificationChannel(
                        new NotificationChannel(CHANNEL, "לוח בית הכנסת", NotificationManager.IMPORTANCE_MIN));
                }
            }
            Notification.Builder builder = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                ? new Notification.Builder(this, CHANNEL)
                : new Notification.Builder(this);
            Notification note = builder
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("לוח בית הכנסת")
                .setContentText("הלוח נשאר על המסך")
                .setOngoing(true)
                .build();
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE) {
                startForeground(NOTE_ID, note, ServiceInfo.FOREGROUND_SERVICE_TYPE_SPECIAL_USE);
            } else {
                startForeground(NOTE_ID, note);
            }
        } catch (Exception e) {
            // Without the foreground it may be frozen behind another app; it still runs while the board is up.
            Log.w(TAG, "Guard could not go to the foreground: " + e.getMessage());
        }
        handler.removeCallbacks(tick);
        handler.postDelayed(tick, TICK_MS);
        Log.i(TAG, "Guard started");
        try {
            BoxJournal.start(this);
        } catch (Throwable t) {
            Log.w(TAG, "The journal did not start: " + t.getMessage());
        }
        if (Build.VERSION.SDK_INT >= 29) {
            try {
                final Context c = getApplicationContext();
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                android.os.PowerManager.OnThermalStatusChangedListener l = status -> {
                    try {
                        heat(c, status);
                    } catch (Throwable ignored) { /* the board goes on */ }
                };
                if (pm != null) {
                    pm.addThermalStatusListener(JournalStore.io, l);
                    thermalListener = l;
                }
            } catch (Throwable t) {
                Log.w(TAG, "No temperature witness: " + t.getMessage());
            }
        }
        // And the box's own sleep switched off, where its command line is open to the app (BoxShell).
        BoxShell.keepAwake(this);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        // Taken by the system: started again, and the board with it if it is not in front.
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(tick);
        holdCpu(false);
        if (Build.VERSION.SDK_INT >= 29 && thermalListener != null) {
            try {
                android.os.PowerManager pm = (android.os.PowerManager) getSystemService(Context.POWER_SERVICE);
                if (pm != null) pm.removeThermalStatusListener((android.os.PowerManager.OnThermalStatusChangedListener) thermalListener);
            } catch (Throwable ignored) { /* gone with the service */ }
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
