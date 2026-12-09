package com.ticnutai.bsr3synagogue.tv;

import android.app.AlarmManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.provider.Settings;
import android.util.Log;

import org.json.JSONObject;

import java.util.concurrent.Future;

/**
 * Opens the board again when it is not on the screen.
 *
 * Everything else that watches this display watches it from the inside: the
 * copy on the device covers the server going away, the page watchdog covers a
 * main thread that has stopped answering, the nightly restart covers slow
 * build-up. All of them are JavaScript, and none of them can run once the
 * process itself is gone - which is the case that actually left a board dark.
 *
 * What happened, from the screen's own log: it reported for three days, and
 * then at 15:27 on shabbat it simply stopped. No error, no reboot, no outage.
 * Android had taken the process, and nothing was left running to notice. The
 * nightly alarm did fire the next morning, found no board, and returned - it
 * was written to leave opening the board to the boot receiver, and the device
 * had not booted. So the wall stayed dark for a day and a half, until a person
 * looked at it.
 *
 * An alarm is the one thing here that outlives the app: it is held by the
 * system, and firing it starts the process again whether or not anything of
 * the app is left. So every quarter of an hour it asks one question - is the
 * board on the screen - and if it is not, it opens it. When the board is fine
 * this costs a wakeup and a look at a list.
 *
 * Inexact on purpose (setInexactRepeating): the system is free to line it up
 * with other wakeups, which is kinder to a box that runs for months, and a few
 * minutes either way is nothing against a board that is already dark.
 *
 * It needs the same exemption the boot receiver needs - Android 10 and later
 * refuse a background activity start and drop it silently. That is the
 * "display over other apps" permission, granted once over ADB:
 *   node scripts/tv-control.mjs autostart
 *
 * One case this cannot cover, measured rather than assumed: a force-stop.
 * "Force stop" in Android's app settings, or `am force-stop`, cancels every
 * alarm the app holds and marks it stopped, and a stopped app is not sent
 * broadcasts - so the thing that would restart it has been taken away along
 * with it. Checked on the box: after a force-stop `dumpsys alarm` has no
 * KEEPALIVE entry at all and the package reads stopped=true. Nothing inside
 * an app can defend against that, and it is not what takes a board down on
 * its own - it takes a person in the settings screen. A reboot brings it
 * back through the boot receiver; so does opening the app once.
 *
 * What it does cover is the case that did happen: the system reclaiming the
 * process. That leaves the alarm registered and the app un-stopped, which is
 * the state this was written for.
 */
public class Keepalive extends BroadcastReceiver {

    private static final String TAG = "ShulHubTvKeepalive";
    private static final String ACTION = "com.ticnutai.bsr3synagogue.tv.KEEPALIVE";
    private static final long EVERY_MS = 15 * 60_000L;
    /** Asked for at the same moment the board is starting; give it room to say so. */
    private static final long FIRST_MS = 5 * 60_000L;

    /** Arms the repeating check. Safe to call often - the alarm replaces itself. */
    public static void schedule(Context context) {
        AlarmManager alarms = (AlarmManager) context.getSystemService(Context.ALARM_SERVICE);
        if (alarms == null) return;
        try {
            // Armed on the time-since-boot clock, and measured on it in the journal: the wall clock is not to
            // be trusted across arming and firing (a box with no clock battery boots in its firmware's year
            // and jumps to the real date when network time arrives; a clock set back makes a wall-clock alarm
            // fire that much later). Either way, measured on the wall, it read as an alarm the system held
            // back. The same PendingIntent replaces an alarm armed on the wall clock by an older version.
            final long dueEl = SystemClock.elapsedRealtime() + FIRST_MS;
            alarms.setInexactRepeating(
                AlarmManager.ELAPSED_REALTIME_WAKEUP,
                dueEl,
                EVERY_MS,
                pending(context));
            // When it is due, for the journal: an alarm that comes hours late was held back by the system.
            final Context c = context.getApplicationContext();
            JournalStore.io.execute(() -> {
                try {
                    if (JournalStore.unlocked(c)) c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE).edit()
                        .remove("ka_due").putLong("ka_due_el", dueEl).putString("ka_due_boot", JournalStore.bootKey(c)).apply();
                } catch (Throwable ignored) { /* the alarm itself is armed */ }
            });
            Log.i(TAG, "Keepalive armed, every " + (EVERY_MS / 60_000) + " minutes");
        } catch (Exception e) {
            // A board that runs without this is the board as it was; it must
            // never be the reason the board does not start.
            Log.w(TAG, "Could not arm the keepalive: " + e.getMessage());
        }
    }

    private static PendingIntent pending(Context context) {
        Intent intent = new Intent(context, Keepalive.class).setAction(ACTION);
        return PendingIntent.getBroadcast(
            context, 0, intent, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        BoardApp.markVia("keepalive");
        final Context c = context.getApplicationContext();
        final long firedWall = System.currentTimeMillis();
        final long firedEl = SystemClock.elapsedRealtime();
        // When this firing was due (time since boot), read before schedule() below writes the next one (the
        // same thread, in order). Only from this boot: the time since boot starts again at every boot.
        Future<Long> due = null;
        try {
            due = JournalStore.io.submit(() -> {
                if (!JournalStore.unlocked(c)) return 0L;
                SharedPreferences p = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
                return JournalStore.bootKey(c).equals(p.getString("ka_due_boot", null)) ? p.getLong("ka_due_el", 0) : 0L;
            });
        } catch (Throwable ignored) { /* said without its lateness */ }
        // setInexactRepeating survives, but a device that dropped the alarm
        // (some boxes do, after an update) gets it back here.
        schedule(context);

        // The guard that keeps the board in front (BoardGuard): started again if the system took it.
        BoardGuard.start(context);

        boolean showing = boardIsShowing(context);
        // Android 10+ drops a background start silently without "display over other apps" (the home app
        // aside) - so for the journal, opening the board is a request, and this says it was likely blocked.
        boolean noOverlay = false;
        try {
            noOverlay = !showing && Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q
                && !Settings.canDrawOverlays(context) && !BoardGuard.isHomeScreen(context);
        } catch (Throwable ignored) { /* said without it */ }
        try {
            note(c, goAsync(), due, firedWall, firedEl, showing, !showing && !MainActivity.rendererBackingOff(c), noOverlay);
        } catch (Throwable ignored) { /* the board comes first */ }
        if (showing) return;
        // The board's page crashed again and again: it is let be for a while (MainActivity).
        if (MainActivity.rendererBackingOff(context)) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q && !Settings.canDrawOverlays(context)) {
            // Say it rather than fail quietly: this is the one permission that
            // decides whether an unattended board can bring itself back.
            Log.w(TAG, "The board is not on the screen and 'display over other apps' is not granted, "
                + "so Android will block opening it. Grant it: node scripts/tv-control.mjs autostart");
        }

        try {
            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            context.startActivity(launch);
            Log.i(TAG, "Board was not on the screen; asked for it to open");
        } catch (Exception e) {
            Log.w(TAG, "Could not open the board: " + e.getMessage());
        }
    }

    /**
     * The firing, for the box's journal - written only when it says something: the alarm brought a dead
     * app back, it came very late, it asked to open the board, or it is the first firing while the box sleeps
     * (later ones while asleep are only counted, and said once when the box is next found awake: flushSleep). This is
     * what answers "during the dark hours, do the quarter-hour alarms fire, and does the guard run then?"
     *
     * "Asked to open the board" is said only with the screen on, and once per run of misses (until the board is
     * seen in front again). With the screen off the board is never in front, so on a kiosk box every firing
     * of a night asleep "opens" it - and opening it then shows nothing: those are counted with the firings.
     */
    private static void note(Context c, PendingResult pending, Future<Long> dueF, long firedWall, long firedEl, boolean showing,
                             boolean opens, boolean noOverlay) {
        long el = SystemClock.elapsedRealtime();
        final boolean fresh = "keepalive".equals(BoardApp.via()) && el - BoardApp.procStartEl < 15_000L;
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        final boolean interactive = pm == null || pm.isInteractive();
        final boolean blocked = NetWatch.blocked();
        final boolean online = OfflineStore.online(c);
        final long tickAge = BoardGuard.lastTickAt == 0 ? -1 : el - BoardGuard.lastTickAt;
        JournalStore.io.execute(() -> {
            try {
                if (!JournalStore.unlocked(c)) return;
                long dueEl = 0;
                try {
                    dueEl = dueF == null ? 0 : dueF.get();
                } catch (Throwable ignored) { /* not known */ }
                // On the time-since-boot clock, which a clock set forward or back does not move.
                long late = dueEl > 0 ? Math.max(0, firedEl - dueEl) : 0;
                JSONObject d = new JSONObject().put("fresh", fresh).put("interactive", interactive).put("blocked", blocked)
                    .put("online", online).put("tickAgeMs", tickAge).put("lateMs", late).put("opens", opens).put("noOverlay", noOverlay);
                SharedPreferences p = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
                boolean openSaid = p.getBoolean("ka_open_said", false);
                if (fresh) {
                    BoxJournal.note(c, "warn", "box-alarm", "האפליקציה לא רצה, ובדיקת הרבע שעה הפעילה אותה מחדש", d, 0);
                } else if (late > 30 * 60_000L) {
                    BoxJournal.note(c, "warn", "box-alarm", "בדיקת הרבע שעה הגיעה באיחור של " + JournalStore.span(late) + " (המערכת דחתה אותה)", d, 0);
                } else if (opens && interactive && !openSaid) {
                    // Worded as a request: a blocked start is not reported back to the app.
                    BoxJournal.note(c, noOverlay ? "warn" : "info", "box-alarm", "בדיקת הרבע שעה מצאה שהלוח לא על המסך וביקשה לפתוח אותו"
                        + (noOverlay ? "; כנראה שהמערכת חסמה את זה, כי לאפליקציה אין הרשאה להופיע מעל אפליקציות אחרות" : ""), d, 0);
                    p.edit().putBoolean("ka_open_said", true).apply();
                }
                if (showing && openSaid) p.edit().remove("ka_open_said").apply();
                // Firings counted during a sleep that ended without the screen-on being heard (the box was
                // restarted while asleep, or the process was gone when the screen came on): said now, so that
                // two sleeps are never counted as one and the next sleep gets its own first line.
                if (p.getInt("ka_sleep_n", 0) > 0) {
                    String was = p.getString("ka_sleep_boot", null);
                    boolean restarted = was != null && !was.equals(JournalStore.bootKey(c));
                    if (interactive || restarted) flushSleep(c, p, restarted);
                }
                if (!interactive) {
                    int n = p.getInt("ka_sleep_n", 0);
                    boolean guardRan = tickAge >= 0 && tickAge < 60_000L;
                    SharedPreferences.Editor e = p.edit();
                    if (n == 0) {
                        String net = blocked ? "האינטרנט חסום לאפליקציה" : online ? "יש אינטרנט" : "אין אינטרנט";
                        String guard = tickAge < 0 ? "השומר לא רץ" : guardRan ? "השומר רץ" : "השומר לא רץ כבר " + JournalStore.span(tickAge);
                        BoxJournal.note(c, "info", "box-alarm", "בדיקת הרבע שעה רצה ב-" + JournalStore.hhmm(firedWall)
                            + " כשהקופסה ישנה (המסך כבוי, " + net + ", " + guard + ")", d, 0);
                        e.putString("ka_sleep_boot", JournalStore.bootKey(c));
                    }
                    e.putInt("ka_sleep_n", n + 1).putLong("ka_sleep_last", firedWall)
                        .putInt("ka_sleep_guard", p.getInt("ka_sleep_guard", 0) + (guardRan ? 1 : 0))
                        .putInt("ka_sleep_open", p.getInt("ka_sleep_open", 0) + (opens ? 1 : 0)).apply();
                }
            } catch (Throwable t) {
                Log.w(TAG, "Alarm not written: " + t.getMessage());
            } finally {
                try {
                    pending.finish();
                } catch (Throwable ignored) { /* already answered */ }
            }
        });
    }

    /** The box woke (BoxJournal, at the screen coming on): the firings counted while it slept, said once. */
    static void sleepSummary(Context context) {
        final Context c = context.getApplicationContext();
        JournalStore.io.execute(() -> {
            try {
                if (!JournalStore.unlocked(c)) return;
                SharedPreferences p = c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
                String was = p.getString("ka_sleep_boot", null);
                flushSleep(c, p, was != null && !was.equals(JournalStore.bootKey(c)));
            } catch (Throwable t) {
                Log.w(TAG, "Sleep summary not written: " + t.getMessage());
            }
        });
    }

    /**
     * The firings counted during one sleep, said once and cleared (on the journal's thread). `restarted`:
     * the box was restarted after they were counted, so the sleep ended in a restart rather than a wake.
     */
    private static void flushSleep(Context c, SharedPreferences p, boolean restarted) throws Exception {
        int n = p.getInt("ka_sleep_n", 0), g = p.getInt("ka_sleep_guard", 0), o = p.getInt("ka_sleep_open", 0);
        long last = p.getLong("ka_sleep_last", 0);
        p.edit().remove("ka_sleep_n").remove("ka_sleep_guard").remove("ka_sleep_last").remove("ka_sleep_open")
            .remove("ka_sleep_boot").apply();
        if (n < 2) return;
        BoxJournal.note(c, "info", "box-alarm", "בזמן השינה בדיקת הרבע שעה רצה " + JournalStore.times(n) + " (האחרונה ב-" + JournalStore.hhmm(last) + "), "
            + (g > 0 ? "והשומר רץ בזמן הזה " + JournalStore.times(g) : "והשומר לא רץ אף פעם בזמן הזה")
            + (o > 0 ? "; " + JournalStore.times(o) + " היא מצאה שהלוח לא על המסך וביקשה לפתוח אותו" : "")
            + (restarted ? " (השינה הזאת הסתיימה בהפעלה מחדש של הקופסה)" : ""),
            new JSONObject().put("firings", n).put("guardRan", g).put("asked", o).put("restarted", restarted), 0);
    }

    /**
     * Is the board open?
     *
     * `boardCreatedAt` is set when the screen is created and cleared when it
     * is destroyed - a field in our own process. That is exactly what makes it
     * the right answer here: if the process was taken, the alarm starts a new
     * one and the field reads zero, which is the truth. If the board is up, it
     * is not zero and nothing happens.
     *
     * What it does not cover is a board that is running with something else in
     * front of it - a system dialog, the TV launcher. From the hall that looks
     * the same as dark, and it would need the foreground importance of our own
     * process to tell, which is not readable honestly from inside a broadcast.
     * Left out rather than guessed at: opening the board every quarter of an
     * hour over whatever an engineer put on the screen would be worse.
     */
    private boolean boardIsShowing(Context context) {
        if (NightlyRestart.boardCreatedAt == 0) return false;
        // On a box whose home screen is the board (kiosk) the screen is the board's alone: a board
        // that runs behind something else is not showing. The guard brings it back within seconds;
        // this is the same answer a quarter of an hour later, should the guard have been taken too.
        if (!BoardGuard.boardInFront() && BoardGuard.isHomeScreen(context) && !BoardGuard.paused(context)) return false;
        return true;
    }
}
