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
    private static final long TICK_MS = 5_000L;
    /** Away this long before it is brought back: a system dialog flickers past in less. */
    private static final long GRACE_MS = 10_000L;
    private static final long HOME_CHECK_MS = 60_000L;
    static final int MAX_PAUSE_MINUTES = 120;

    /** Boards started and not stopped: more than none means the board is what the screen shows. */
    private static volatile int started = 0;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private long awaySince = 0;
    private long homeCheckedAt = 0;
    private boolean home = false;
    /** The box asleep: since when, when it was last told to wake, and how many times. */
    private long asleepSince = 0;
    private long wokeAt = 0;
    private int wakeTries = 0;
    /** Keeps the box's processor (and so its network) up while it shows nothing but the board. */
    private android.os.PowerManager.WakeLock cpu;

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
        prefs(context).edit().putLong(PAUSE_UNTIL, m == 0 ? 0 : System.currentTimeMillis() + m * 60_000L).apply();
        Log.i(TAG, m == 0 ? "Pause ended" : "Paused for " + m + " minutes");
        BoxJournal.note(context, "info", "box-guard", m == 0 ? "ההשהיה של השומר הסתיימה" : "השומר הושהה ל-" + m + " דקות (תחזוקה)");
    }

    static boolean paused(Context context) {
        long until = prefs(context).getLong(PAUSE_UNTIL, 0);
        long now = System.currentTimeMillis();
        // A clock set back must not leave the guard asleep for a year.
        return until > now && until - now <= MAX_PAUSE_MINUTES * 60_000L;
    }

    private static SharedPreferences prefs(Context context) {
        return context.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** Is the board this box's home screen (kiosk)? Only then is the screen the board's alone. */
    static boolean isHomeScreen(Context context) {
        try {
            Intent homeIntent = new Intent(Intent.ACTION_MAIN).addCategory(Intent.CATEGORY_HOME);
            ResolveInfo r = context.getPackageManager().resolveActivity(homeIntent, PackageManager.MATCH_DEFAULT_ONLY);
            return r != null && r.activityInfo != null && context.getPackageName().equals(r.activityInfo.packageName);
        } catch (Exception e) {
            return false;
        }
    }

    /** Opens the board over whatever is on the screen. */
    static void bringBoard(Context context, String why) {
        try {
            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT);
            context.startActivity(launch);
            Log.i(TAG, "Board brought back to the front: " + why);
        } catch (Exception e) {
            Log.w(TAG, "Could not bring the board back: " + e.getMessage());
        }
    }

    private final Runnable tick = new Runnable() {
        @Override
        public void run() {
            try {
                // Commands for the box itself, from anywhere - whether the board is in front or not (BoxShell).
                BoxShell.tick(BoardGuard.this);
                // And what happens to the box, sent to the screen's log (BoxJournal).
                BoxJournal.tick(BoardGuard.this);
                // And the Wi-Fi switched on when the cable has no internet (NetFailover).
                NetFailover.tick(BoardGuard.this);
                look();
            } catch (Exception e) {
                Log.w(TAG, "Guard tick failed: " + e.getMessage());
            }
            handler.postDelayed(this, TICK_MS);
        }
    };

    private void look() {
        long now = SystemClock.elapsedRealtime();
        // First, and whatever is on the screen: whether this box shows only the board - and if so its
        // processor is kept up, so that a screen that goes dark does not take the network with it.
        if (homeCheckedAt == 0 || now - homeCheckedAt > HOME_CHECK_MS) {
            home = isHomeScreen(this);
            homeCheckedAt = now;
            holdCpu(home);
        }
        if (boardInFront()) {
            awaySince = 0;
            asleepSince = 0;
            wakeTries = 0;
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
        if (awaySince == 0) {
            awaySince = now;
            BoxJournal.boardCovered(this);
            return;
        }
        if (now - awaySince < GRACE_MS) return;
        bringBoard(this, "something else was on the screen for " + ((now - awaySince) / 1000) + "s");
        BoxJournal.note(this, "info", "box-guard", "השומר החזיר את הלוח למסך אחרי " + ((now - awaySince) / 1000) + " שניות");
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

    /** Wakes the box and puts the board in front: by the app's own means, and through the box's command line where that is open to it. */
    static void wake(Context context) {
        final Context c = context.getApplicationContext();
        try {
            android.os.PowerManager power = (android.os.PowerManager) c.getSystemService(Context.POWER_SERVICE);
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
            if (BoxShell.enabled(c)) {
                try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                    adb.shell("input keyevent KEYCODE_WAKEUP", 10_000);
                } catch (Exception e) {
                    Log.w(TAG, "Could not wake the box through its command line: " + e.getMessage());
                }
            }
            bringBoard(c, "the box was asleep");
        }).start();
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
        BoxJournal.start(this);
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
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }
}
