package com.ticnutai.bsr3synagogue.tv;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONObject;

import java.util.Calendar;

/**
 * Starts the board afresh once a night, at 03:45.
 *
 * Signage that runs for months is restarted every night while nobody is
 * looking; slow build-up (memory a WebView never gives back, a renderer that
 * gets heavier by the week) is not something any single check catches. A
 * device reboot is reserved for system apps, so the board does what an app
 * can: it closes its screen and opens a new one - a new activity, a new
 * WebView, the page loaded from scratch.
 *
 * The page also reloads itself at 03:30 (src/tv/watchdog.ts), so a board
 * whose alarm never fires still gets a fresh page; this one also replaces the
 * WebView, which a page reload cannot.
 *
 * Inexact on purpose: setWindow needs no "exact alarm" permission, and ten
 * minutes either way at 04:00 makes no difference to anyone.
 */
public class NightlyRestart extends BroadcastReceiver {
    private static final String TAG = "ShulHubTvNightly";
    private static final String ACTION = "com.ticnutai.bsr3synagogue.tv.NIGHTLY_RESTART";
    private static final int HOUR = 3;
    private static final int MINUTE = 45;
    private static final long WINDOW_MS = 10 * 60_000L;
    /** A board that came up within the hour is fresh already (power cut, or last night's restart ran late). */
    private static final long MIN_UPTIME_MS = 60 * 60_000L;
    /** When the alarm was armed for, on the wall clock (schedule). */
    private static final String EXTRA_DUE = "due";
    /** The same moment on the time-since-boot clock, which setting the clock does not move. */
    private static final String EXTRA_DUE_EL = "dueEl";
    /** Further than this from its time, the alarm did not come from tonight's 03:45. */
    private static final long LATE_MS = 2 * 60 * 60_000L;
    /** The wall clock and the time since boot disagreeing by more than this: the clock was set in between. */
    private static final long CLOCK_SET_MS = 10 * 60_000L;

    /** Set by MainActivity: when the current screen was created, 0 when there is none. */
    static volatile long boardCreatedAt = 0;

    /** Arms the next 03:45. Safe to call often: the same PendingIntent replaces itself. */
    public static void schedule(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;

        Calendar next = Calendar.getInstance();
        next.set(Calendar.HOUR_OF_DAY, HOUR);
        next.set(Calendar.MINUTE, MINUTE);
        next.set(Calendar.SECOND, 0);
        next.set(Calendar.MILLISECOND, 0);
        long nowWall = System.currentTimeMillis();
        if (next.getTimeInMillis() <= nowWall) next.add(Calendar.DAY_OF_YEAR, 1);

        // The moment it was armed for rides along, on both clocks (FLAG_UPDATE_CURRENT replaces it): see onReceive.
        Intent intent = new Intent(context, NightlyRestart.class).setAction(ACTION)
            .putExtra(EXTRA_DUE, next.getTimeInMillis())
            .putExtra(EXTRA_DUE_EL, SystemClock.elapsedRealtime() + (next.getTimeInMillis() - nowWall));
        PendingIntent pending = PendingIntent.getBroadcast(
            context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        try {
            alarms.setWindow(AlarmManager.RTC_WAKEUP, next.getTimeInMillis(), WINDOW_MS, pending);
            Log.i(TAG, "Next nightly restart around " + next.getTime());
        } catch (Exception e) {
            // Never let the schedule take the board down with it.
            Log.w(TAG, "Could not schedule the nightly restart: " + e.getMessage());
        }
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        BoardApp.markVia("nightly");
        schedule(context); // tomorrow, whatever happens next
        // A box with no clock battery boots in its firmware's year, and the boot arms 03:45 of that day.
        // When network time sets the real clock that alarm is long past and fires at once - in the
        // afternoon. Not the night: no restart and no nightly line; the alarm was just armed again for the
        // real 03:45. A night alarm the system held back past 05:00 is not run either: the board is not
        // restarted at dawn, and the page reloaded itself at 03:30 anyway. (Alarms armed before this
        // version carry no time: the hour of the night alone decides.) Only a board that is up is left
        // alone: one that is not running is opened at any hour, as act() explains.
        final long created = boardCreatedAt;
        try {
            long due = intent.getLongExtra(EXTRA_DUE, 0), dueEl = intent.getLongExtra(EXTRA_DUE_EL, 0);
            long now = System.currentTimeMillis(), el = SystemClock.elapsedRealtime();
            int hour = Calendar.getInstance().get(Calendar.HOUR_OF_DAY);
            boolean night = hour >= HOUR && hour < HOUR + 2 && (due <= 0 || Math.abs(now - due) < LATE_MS);
            if (!night && created == 0) {
                Log.i(TAG, "Nightly alarm came out of the night hours, but the board was not running; opening it");
            } else if (!night) {
                // Why, as it was: the clock was set (the two clocks disagree about how long it has been),
                // or the alarm came late (they agree), or - an alarm with no time - only that it came out of hours.
                boolean clockSet = due > 0 && dueEl > 0 && Math.abs((now - due) - (el - dueEl)) > CLOCK_SET_MS;
                long late = clockSet || due <= 0 ? 0 : Math.max(0, dueEl > 0 ? el - dueEl : now - due);
                String msg;
                if (clockSet) {
                    Log.i(TAG, "Nightly alarm out of its time (the clock was set after it was armed); moved to the next 03:45");
                    msg = "השעון של הקופסה כוון אחרי שההפעלה הלילית נקבעה, ולכן היא לא רצה עכשיו (" + JournalStore.hhmm(now) + ") ונקבעה מחדש ל-03:45";
                } else if (late > CLOCK_SET_MS) {
                    Log.i(TAG, "Nightly alarm came " + (late / 60_000) + " minutes late, out of the night; moved to the next 03:45");
                    msg = "ההפעלה הלילית הגיעה באיחור של " + JournalStore.span(late) + " (המערכת דחתה אותה), ולכן לא רצה ב-"
                        + JournalStore.hhmm(now) + ", אחרי שעות הלילה; היא נקבעה מחדש ל-03:45";
                } else {
                    Log.i(TAG, "Nightly alarm came out of the night hours; moved to the next 03:45");
                    msg = "ההפעלה הלילית הגיעה ב-" + JournalStore.hhmm(now) + ", מחוץ לשעות הלילה, ולכן לא רצה; היא נקבעה מחדש ל-03:45";
                }
                try {
                    BoxJournal.note(context.getApplicationContext(), late > CLOCK_SET_MS ? "warn" : "info", "box-alarm", msg,
                        new JSONObject().put("due", due).put("firedAt", now).put("clockSet", clockSet).put("lateMs", late), 0);
                } catch (Throwable ignored) { /* skipped all the same */ }
                return;
            }
        } catch (Throwable ignored) { /* the night's run goes ahead as before */ }
        final String branch = act(context);
        try {
            note(context.getApplicationContext(), goAsync(), branch, created);
        } catch (Throwable ignored) { /* the restart comes first */ }
    }

    /**
     * The night's restart in the box's journal, always (it is the one moment each night the app is sure
     * to be asked to act): what it found and did, and - 5 seconds later - whether the screen is on.
     *
     * A start is not reported back (Android 10+ drops a blocked background start silently), so "opened"
     * is said only when a new board screen was created by then: `created` is the one act() found.
     */
    private static void note(Context c, PendingResult pending, String branch, long created) {
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        final boolean interactive = pm == null || pm.isInteractive();
        final boolean blocked = NetWatch.blocked();
        final long firedWall = System.currentTimeMillis();
        new Handler(Looper.getMainLooper()).postDelayed(() -> {
            final boolean after = pm == null || pm.isInteractive();
            try {
                String state = interactive ? "הקופסה הייתה ערה" : "הקופסה הייתה ישנה, המסך כבוי";
                if (blocked) state += " והאינטרנט חסום לאפליקציה";
                long now = boardCreatedAt;
                boolean came = now != 0 && now != created;
                boolean noOverlay = false;
                try {
                    noOverlay = Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                        && !Settings.canDrawOverlays(c) && !BoardGuard.isHomeScreen(c);
                } catch (Throwable ignored) { /* said without it */ }
                String why = noOverlay ? " (כנראה כי לאפליקציה אין הרשאה להופיע מעל אפליקציות אחרות)" : "";
                String did;
                switch (branch) {
                    case "opened": did = came ? "הלוח לא היה פתוח, ונפתח"
                        : "הלוח לא היה פתוח; האפליקציה ביקשה לפתוח אותו, אבל הוא עוד לא נפתח" + why; break;
                    case "restarted": did = came ? "הלוח נפתח מחדש"
                        : "האפליקציה ביקשה לפתוח את הלוח מחדש, אבל הוא עוד לא נפתח מחדש" + why; break;
                    case "offline": did = ""; break;
                    case "fresh": did = ""; break;
                    default: did = "פתיחת הלוח נכשלה"; break;
                }
                String msg = "offline".equals(branch) ? "ההפעלה הלילית דולגה: אין אינטרנט, הלוח שעל המסך נשאר"
                    : "fresh".equals(branch) ? "ההפעלה הלילית דולגה: הלוח עלה לפני פחות משעה"
                    : "ההפעלה הלילית (" + JournalStore.hhmm(firedWall) + "): " + state + "; " + did + ". אחרי 5 שניות המסך " + (after ? "דלוק" : "כבוי");
                boolean asked = "opened".equals(branch) || "restarted".equals(branch);
                BoxJournal.note(c, asked && !came ? "warn" : "info", "box-alarm", msg, new JSONObject().put("branch", branch).put("interactive", interactive)
                    .put("blocked", blocked).put("screenAfter", after).put("opened", asked && came).put("noOverlay", noOverlay), JournalStore.PIN);
            } catch (Throwable t) {
                Log.w(TAG, "Nightly restart not written: " + t.getMessage());
            } finally {
                try {
                    pending.finish();
                } catch (Throwable ignored) { /* already answered */ }
            }
        }, 5_000L);
    }

    /** What the night's restart does; returns which way it went, for the journal. */
    private static String act(Context context) {
        long created = boardCreatedAt;
        if (created == 0) {
            // The board is not open. This used to return, on the reasoning
            // that opening it was the boot receiver's job - but the boot
            // receiver only runs on a boot, and a board that Android took at
            // three in the afternoon never sees one. That is how a screen
            // stayed dark from shabbat afternoon until somebody looked at it
            // on Sunday evening. The alarm has already woken the process; the
            // cheapest thing it can do with that is open the board.
            Log.i(TAG, "The board was not running; opening it");
        } else if (!OfflineStore.online(context)) {
            // No internet: the page that is up holds everything it read while there was some, and a
            // new one would come up as the APK's copy with less. It stays; tomorrow night asks again.
            Log.i(TAG, "Nightly restart skipped: no internet, the board that is up stays");
            return "offline";
        } else if (SystemClock.elapsedRealtime() - created < MIN_UPTIME_MS) {
            Log.i(TAG, "Nightly restart skipped: the board started less than an hour ago");
            return "fresh";
        }
        try {
            Intent launch = new Intent(context, MainActivity.class);
            // Clear the task: the old screen and its WebView are destroyed, and a new one is created.
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
            context.startActivity(launch);
            Log.i(TAG, "Nightly restart requested");
            return created == 0 ? "opened" : "restarted";
        } catch (Exception e) {
            Log.w(TAG, "Nightly restart failed: " + e.getMessage());
            return "failed";
        }
    }
}
