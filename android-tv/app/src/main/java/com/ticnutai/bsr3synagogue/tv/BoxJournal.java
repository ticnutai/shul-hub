package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;

/**
 * What happens to the box itself, written down as it happens.
 *
 * The board's own log (the page's, tv_events) says a screen was away and for
 * how long - "ניתוק של 14 שעות" - and nothing about why: the page that writes
 * it is the first thing to stop. Both boxes of אפי קפיטל went dark every
 * afternoon and came back at 03:45, and nobody could say whether it was the
 * power, the network, the remote or the TV (9.12.2026: "is there a log that
 * shows what happened? if not, one is needed").
 *
 * This one is kept by the app itself, which runs whether the board is in front
 * or not: the box going to sleep and waking (and, where the box's command line
 * is open to the app, the reason Android itself gives), shutting down, the
 * network (NetWatch), the TV at the other end of the cable, Android's power
 * restrictions as they switch on and off, another app over the board and the
 * board brought back - and, from 1.53, the black box: what a start finds about
 * the time before it (BoxStamp, ExitReasons), the app's own runs that stopped
 * (BoardGuard), the alarms, the renderer, the minute-by-minute state (BoxState).
 *
 * Each line is kept on the box first (JournalStore) - a box that is about to
 * lose its network or its power has no time to send anything - and sent to the
 * screen's log on the server (tv_log, the same list the gabbai's page shows)
 * whenever there is internet.
 */
final class BoxJournal {

    private static final String TAG = "ShulHubTvJournal";

    private static BroadcastReceiver receiver;

    private BoxJournal() {}

    /* ------------------------------------------------------------- lines -- */

    /** One line: kept on the box at once, sent when there is internet. `level`: info, warn or error. */
    static void note(Context context, String level, String kind, String message) {
        JournalStore.note(context, level, kind, message, null, 0, 0);
    }

    /** The same, with details (raw values for the admin's export) and JournalStore.PIN / SYNC. */
    static void note(Context context, String level, String kind, String message, JSONObject details, int flags) {
        JournalStore.note(context, level, kind, message, details, flags, 0);
    }

    /** A line about a moment that has passed (a gap, an exit): `atWall` is when it happened. */
    static void noteAt(Context context, String level, String kind, String message, JSONObject details, int flags, long atWall) {
        JournalStore.note(context, level, kind, message, details, flags, atWall);
    }

    /** From the guard's tick: sends what is kept, now and then, off the main thread; and what waited for the clock. */
    static void tick(Context context) {
        JournalStore.tick(context);
        BoxStamp.flushHeld(context);
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
    }

    /* ------------------------------------------------------------ events -- */

    /** What is in front of the board, where that can be known; "" otherwise (off the main thread: it may ask the box's command line). */
    static String whatIsInFront(Context c) {
        return BoxEvidence.whatIsInFront(c);
    }

    /** Something else came up over the board (from the guard): said, with what it is where that can be known. */
    static void boardCovered(Context context) {
        final Context c = context.getApplicationContext();
        try {
            BoxEvidence.evidence.execute(() -> {
                try {
                    String pkg = whatIsInFront(c);
                    boolean known = !pkg.isEmpty() && !pkg.equals(c.getPackageName());
                    note(c, "warn", "box-covered", known ? "על המסך עלה במקום הלוח: " + BoxEvidence.appName(pkg) : "משהו אחר עלה על המסך במקום הלוח",
                        known ? JournalStore.jsonOf("pkg", pkg) : null, 0);
                } catch (Throwable t) {
                    Log.w(TAG, "Could not say what covers the board: " + t.getMessage());
                }
            });
        } catch (Throwable ignored) { /* the guard goes on */ }
    }

    /** A power state that Android announces: said only when it really changed (kept in the preferences). */
    private static void powerChange(Context c, String key, boolean now, String on, String off) {
        SharedPreferences p = prefs(c);
        if (p.contains(key) && p.getBoolean(key, false) == now) return;
        boolean first = !p.contains(key);
        p.edit().putBoolean(key, now).apply();
        if (first && !now) return;
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        JSONObject d = new JSONObject();
        try {
            d.put("on", now);
            if (pm != null) {
                d.put("interactive", pm.isInteractive()).put("idle", pm.isDeviceIdleMode());
                if (Build.VERSION.SDK_INT >= 33) d.put("lps", pm.isLowPowerStandbyEnabled());
            }
        } catch (Exception ignored) { /* the message is enough */ }
        note(c, now ? "warn" : "info", "box-power", now ? on : off, d, 0);
    }

    /** Starts listening, from the guard's service. Safe to call again. */
    static synchronized void start(Context context) {
        final Context c = context.getApplicationContext();
        if (receiver != null) return;
        // What happened since the last stamp (the gap, the exits, the start line), once per process.
        BoxStamp.atStart(c);

        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                try {
                    handle(c, this, intent);
                } catch (Throwable t) {
                    Log.w(TAG, "Box event not written: " + t.getMessage());
                }
            }
        };
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_OFF);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            filter.addAction(Intent.ACTION_SHUTDOWN);
            filter.addAction("android.intent.action.HDMI_PLUGGED");
            filter.addAction(PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED);
            filter.addAction(PowerManager.ACTION_POWER_SAVE_MODE_CHANGED);
            filter.addAction(Intent.ACTION_DREAMING_STARTED);
            filter.addAction(Intent.ACTION_DREAMING_STOPPED);
            filter.addAction(Intent.ACTION_TIME_CHANGED);
            if (Build.VERSION.SDK_INT >= 33) {
                filter.addAction(PowerManager.ACTION_LOW_POWER_STANDBY_ENABLED_CHANGED);
                filter.addAction(PowerManager.ACTION_DEVICE_LIGHT_IDLE_MODE_CHANGED);
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) c.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
            else c.registerReceiver(receiver, filter);
        } catch (Throwable e) {
            Log.w(TAG, "Could not listen to the box: " + e.getMessage());
        }
        NetWatch.start(c);
    }

    private static void handle(Context c, BroadcastReceiver r, Intent intent) throws Exception {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        long wall = System.currentTimeMillis(), el = SystemClock.elapsedRealtime();
        switch (action) {
            case Intent.ACTION_SCREEN_OFF: {
                // Kept in the preferences, not in a field: a process that dies in its sleep still knows when it fell asleep.
                prefs(c).edit().putLong("asleep_el", el).putString("asleep_boot", JournalStore.bootKey(c)).apply();
                JSONObject d = new JSONObject().put("front", BoardGuard.boardInFront()).put("net", NetWatch.wayCode()).put("blocked", NetWatch.blocked());
                if (Build.VERSION.SDK_INT >= 33 && pm != null) d.put("lps", pm.isLowPowerStandbyEnabled());
                note(c, "warn", "box-sleep", "הקופסה נכנסה למצב שינה (המסך שלה כבה)", d, JournalStore.SYNC);
                BoxStamp.writeNow(c);
                // The reason, asked at once: in a moment the box may be too deep asleep to answer.
                BoxEvidence.sleepStory(c, wall);
                break;
            }
            case Intent.ACTION_SCREEN_ON: {
                SharedPreferences p = prefs(c);
                long since = p.getLong("asleep_el", 0);
                boolean sameBoot = JournalStore.bootKey(c).equals(p.getString("asleep_boot", ""));
                p.edit().remove("asleep_el").remove("asleep_boot").apply();
                note(c, "info", "box-wake", since > 0 && sameBoot && el >= since
                    ? "הקופסה התעוררה אחרי " + JournalStore.span(el - since) + " של שינה"
                    : "הקופסה התעוררה", null, 0);
                BoxEvidence.wakeStory(c);
                Keepalive.sleepSummary(c);
                break;
            }
            case Intent.ACTION_SHUTDOWN: {
                // The mark that tells the next start this was in order, on the disk before the broadcast is answered.
                final BroadcastReceiver.PendingResult pending = r.goAsync();
                try {
                    boolean userspace = intent.getBooleanExtra(Intent.EXTRA_SHUTDOWN_USERSPACE_ONLY, false);
                    BoxStamp.shutdown(c, userspace);
                    note(c, "warn", "box-shutdown", userspace
                        ? "הקופסה מפעילה מחדש את המערכת שלה (בלי כיבוי מלא)"
                        : "הקופסה נכבית או מופעלת מחדש בצורה מסודרת", JournalStore.jsonOf("userspace", userspace), JournalStore.PIN | JournalStore.SYNC);
                } finally {
                    // Answered after both writes above (the same single thread, in order) - or at once if that thread is gone.
                    try {
                        JournalStore.io.execute(() -> {
                            try {
                                pending.finish();
                            } catch (Throwable ignored) { /* already answered */ }
                        });
                    } catch (Throwable t) {
                        pending.finish();
                    }
                }
                break;
            }
            case "android.intent.action.HDMI_PLUGGED": {
                boolean plugged = intent.getBooleanExtra("state", true);
                BoxState.hdmi(plugged);
                // How things stood when the app came up is not something that happened.
                if (r.isInitialStickyBroadcast()) return;
                note(c, plugged ? "info" : "warn", "box-screen-cable", plugged
                    ? "הטלוויזיה מחוברת ופעילה (כבל המסך)"
                    : "הטלוויזיה כבתה או שכבל המסך נותק", null, 0);
                break;
            }
            case Intent.ACTION_DREAMING_STARTED:
                note(c, "warn", "box-dream", "שומר המסך של הקופסה עלה במקום הלוח", null, 0);
                break;
            case Intent.ACTION_DREAMING_STOPPED:
                note(c, "info", "box-dream", "שומר המסך ירד", null, 0);
                break;
            case Intent.ACTION_TIME_CHANGED: {
                // A clock that jumped (or whose jump could not be measured): 03:45 was armed for the date the clock
                // said then, so both alarms are armed again for the real one. Not on every small correction: that
                // could move a nightly alarm already in its window to tomorrow, and keep putting the keepalive off.
                boolean jumped = false;
                try {
                    jumped = JournalStore.timeChanged(c);
                } catch (Throwable t) {
                    Log.w(TAG, "Clock change not written: " + t.getMessage());
                }
                if (jumped) {
                    try {
                        NightlyRestart.schedule(c);
                    } catch (Throwable t) {
                        Log.w(TAG, "Could not arm the nightly restart again: " + t.getMessage());
                    }
                    try {
                        Keepalive.schedule(c);
                    } catch (Throwable t) {
                        Log.w(TAG, "Could not arm the keepalive again: " + t.getMessage());
                    }
                }
                break;
            }
            case PowerManager.ACTION_DEVICE_IDLE_MODE_CHANGED:
                if (pm != null) powerChange(c, "idle", pm.isDeviceIdleMode(),
                    "הקופסה נכנסה למצב חיסכון עמוק ב-" + JournalStore.hhmm(wall) + " (השעונים והרשת נדחים)",
                    "הקופסה יצאה ממצב החיסכון העמוק ב-" + JournalStore.hhmm(wall));
                break;
            case PowerManager.ACTION_POWER_SAVE_MODE_CHANGED:
                if (pm != null) powerChange(c, "powersave", pm.isPowerSaveMode(), "מצב החיסכון בחשמל של הקופסה הודלק", "מצב החיסכון בחשמל של הקופסה כובה");
                break;
            default:
                if (Build.VERSION.SDK_INT >= 33 && pm != null) {
                    if (PowerManager.ACTION_LOW_POWER_STANDBY_ENABLED_CHANGED.equals(action)) {
                        powerChange(c, "lps", pm.isLowPowerStandbyEnabled(), "המתנה החסכונית הודלקה מחדש בקופסה", "המתנה החסכונית כובתה");
                    } else if (PowerManager.ACTION_DEVICE_LIGHT_IDLE_MODE_CHANGED.equals(action)) {
                        powerChange(c, "lightIdle", pm.isDeviceLightIdleMode(),
                            "הקופסה נכנסה למצב חיסכון קל ב-" + JournalStore.hhmm(wall), "הקופסה יצאה ממצב החיסכון הקל ב-" + JournalStore.hhmm(wall));
                    }
                }
                break;
        }
    }
}
