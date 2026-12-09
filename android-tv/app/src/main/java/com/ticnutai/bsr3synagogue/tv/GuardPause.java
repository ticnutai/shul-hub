package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;

/**
 * A pause of the guard asked for over ADB (BoardGuard): the box's own screens
 * are let be for so many minutes, for whoever is setting it up -
 *   adb shell am broadcast -n com.ticnutai.bsr3synagogue.tv/.GuardPause \
 *     -a com.ticnutai.bsr3synagogue.tv.GUARD_PAUSE --ei minutes 30
 * (`--ei minutes 0` ends it). Only ADB may send it: the receiver asks for a
 * permission that the shell holds and no app on the box does.
 */
public class GuardPause extends BroadcastReceiver {

    static final String ACTION = "com.ticnutai.bsr3synagogue.tv.GUARD_PAUSE";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null || !ACTION.equals(intent.getAction())) return;
        BoardGuard.pause(context, intent.getIntExtra("minutes", 30));
    }
}
