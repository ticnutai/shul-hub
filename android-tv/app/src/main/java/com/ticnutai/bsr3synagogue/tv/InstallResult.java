package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/**
 * Android's answer to a silent self-update (AutoUpdate).
 *
 * On success the app has already been replaced and BootReceiver
 * (MY_PACKAGE_REPLACED) brings the board back. If Android wants a person to
 * confirm after all, nothing is opened here - at 03:00 a system dialog would
 * sit over the board until morning. It is remembered instead, and the board
 * shows its "press OK" line (apkUpdate.ts) the next time it looks. If Android
 * refused the file (signed with another key, broken, not for this box), the
 * file is thrown away so the website is asked again (AutoUpdate.dropReady).
 */
public class InstallResult extends BroadcastReceiver {

    /** The versionCode that was committed, put on the result by AutoUpdate.installSilently. */
    static final String EXTRA_CODE = "com.ticnutai.bsr3synagogue.tv.UPDATE_CODE";

    @Override
    public void onReceive(Context context, Intent intent) {
        try {
            int status = intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -999);
            String message = intent.getStringExtra(PackageInstaller.EXTRA_STATUS_MESSAGE);
            String result = status + (message != null ? ": " + message : "");
            if (status != PackageInstaller.STATUS_SUCCESS
                && status != PackageInstaller.STATUS_PENDING_USER_ACTION) {
                AutoUpdate.dropReady(context, intent.getLongExtra(EXTRA_CODE, 0), result);
                return;
            }
            AutoUpdate.prefs(context).edit()
                .putBoolean("needsUser", status == PackageInstaller.STATUS_PENDING_USER_ACTION)
                .putString("lastResult", result)
                .apply();
        } catch (Exception ignored) {
            // A broadcast receiver must not take the app down; the next tick looks again.
        }
    }
}
