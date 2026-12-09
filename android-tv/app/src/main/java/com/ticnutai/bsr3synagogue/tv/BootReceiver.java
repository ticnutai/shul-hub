package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.provider.Settings;
import android.util.Log;

import java.util.concurrent.atomic.AtomicBoolean;

/**
 * Brings the board back up after the TV is powered on.
 *
 * A wall display is unattended: after a power cut the screen would otherwise
 * return to the TV's home launcher and stay there until somebody climbs up and
 * opens the app. Starting from a boot broadcast restores the board on its own.
 *
 * Coverage is broad because Android TV boxes are inconsistent about which boot
 * broadcast they send:
 *
 *  - BOOT_COMPLETED         the standard one
 *  - LOCKED_BOOT_COMPLETED  fires earlier on devices with direct boot
 *  - QUICKBOOT_POWERON      sent by several manufacturers instead of the above
 *
 * Duplicates are harmless: MainActivity is `singleTask`, so a second start
 * brings the existing instance forward rather than creating another.
 *
 * THE CATCH, found on the real device (MECOOL box, Android 14): receiving the
 * broadcast is not enough. Android 10+ forbids a background app from opening an
 * activity and drops the request without telling the app - startActivity()
 * returns normally and nothing appears. The system log shows
 * "Background activity launch blocked ... BAL_BLOCK". The documented way out
 * for a kiosk is the "display over other apps" permission, which a TV can only
 * grant over ADB (`node scripts/tv-control.mjs autostart`). Without it this
 * receiver still runs, and says so in the log instead of claiming success.
 */
public class BootReceiver extends BroadcastReceiver {

    private static final String TAG = "ShulHubTvBoot";
    private static final String QUICKBOOT = "android.intent.action.QUICKBOOT_POWERON";
    private static final String QUICKBOOT_HTC = "com.htc.intent.action.QUICKBOOT_POWERON";
    /** The missing-permission warning, written once per process. */
    private static final AtomicBoolean warned = new AtomicBoolean(false);

    @Override
    public void onReceive(Context context, Intent intent) {
        String action = intent == null ? null : intent.getAction();
        if (action == null) return;

        // MY_PACKAGE_REPLACED: the app has just updated itself (AutoUpdate), and
        // the update ended the old process - the board comes back the same way
        // it comes back after a power cut.
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
            && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)
            && !Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action)
            && !QUICKBOOT.equals(action)
            && !QUICKBOOT_HTC.equals(action)) {
            return;
        }

        // Which door started the app, for the box's journal (BoardApp).
        BoardApp.markVia("boot:" + action);

        // Alarms do not survive a reboot; arm both of them again.
        NightlyRestart.schedule(context);
        Keepalive.schedule(context);
        BoardGuard.start(context);

        boolean mayStartFromBackground =
            Build.VERSION.SDK_INT < Build.VERSION_CODES.Q || Settings.canDrawOverlays(context);

        if (!mayStartFromBackground) {
            // Say it plainly: the system is about to drop this silently.
            Log.w(TAG, "Boot (" + action + ") received, but 'display over other apps' is not granted, "
                + "so Android will block opening the board. Grant it: node scripts/tv-control.mjs autostart");
            // Kept in memory until the box's storage opens (JournalStore), and sent with the rest. Once per
            // process: every boot sends LOCKED_BOOT_COMPLETED and then BOOT_COMPLETED (some boxes QUICKBOOT
            // too) to the same process, and the second warning read in the journal as the problem repeating.
            // LOCKED_BOOT_COMPLETED is left to BOOT_COMPLETED, which always follows it - and by then the
            // home screen can be read (before the unlock the board's screen is not visible to the system).
            if (!Intent.ACTION_LOCKED_BOOT_COMPLETED.equals(action) && warned.compareAndSet(false, true)) {
                try {
                    // On a box whose home screen is the board the system itself opens it after a boot
                    // or an update; what the permission still decides is bringing it back in front.
                    String msg = BoardGuard.isHomeScreen(context)
                        ? "לאפליקציה אין הרשאה לפתוח את הלוח מעצמה (ההרשאה להופיע מעל אפליקציות אחרות). הלוח הוא מסך הבית ולכן ייפתח אחרי הדלקה, אבל ייתכן שלא יחזור למסך לבד כשמשהו אחר מעליו"
                        : "לאפליקציה אין הרשאה לפתוח את הלוח מעצמה (ההרשאה להופיע מעל אפליקציות אחרות), ולכן אחרי הדלקה או עדכון הלוח לא ייפתח לבד";
                    BoxJournal.note(context, "warn", "box-settings", msg, null, 0);
                } catch (Throwable ignored) { /* the start below comes first */ }
            }
        }

        try {
            Intent launch = new Intent(context, MainActivity.class);
            launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            launch.addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP);
            context.startActivity(launch);
            // Worded as a request, not a result: a blocked start is not reported
            // back to the app, so success cannot be observed from here.
            Log.i(TAG, "Requested board start after " + action
                + (mayStartFromBackground ? " (overlay permission granted)" : " (likely blocked)"));
        } catch (Exception e) {
            // A refused start must not crash the receiver, or the system may
            // report the app as misbehaving on every boot.
            Log.w(TAG, "Could not start board after boot: " + e.getMessage());
        }
    }
}
