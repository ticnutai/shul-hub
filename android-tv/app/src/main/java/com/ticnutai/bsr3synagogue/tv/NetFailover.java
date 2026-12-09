package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.os.SystemClock;
import android.util.Log;

import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * Two ways onto the internet, the second taking over when the first fails (the gabbai of אפי קפיטל,
 * 9.12.2026: "when the cable drops, at once to the same Wi-Fi - its password is in the box - and back").
 *
 * Android itself prefers a cable that reaches the internet, and moves to a Wi-Fi that does when the
 * cable stops reaching it - provided the Wi-Fi is on. On a TV box the Wi-Fi is switched off as soon
 * as a cable is plugged in (the box said so on 6.12: "disconnect the Ethernet"), and then nothing is
 * left to move to. So the Wi-Fi is kept on beside the cable (BoxShell.KEEP_AWAKE: `svc wifi enable`),
 * and should the box be without the internet all the same for a minute and a half, the Wi-Fi is
 * switched on again here, and once more every few minutes while it lasts. Through the box's own
 * command line (an app may not switch the Wi-Fi itself), so only where that is open to the app.
 */
final class NetFailover {

    private static final String TAG = "ShulHubTvNet";
    private static final long OFFLINE_BEFORE_MS = 90_000L;
    private static final long AGAIN_EVERY_MS = 5 * 60_000L;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static volatile long offlineSince = 0;
    private static volatile long triedAt = 0;

    private NetFailover() {}

    /** From the guard's tick. */
    static void tick(Context context) {
        Context c = context.getApplicationContext();
        long now = SystemClock.elapsedRealtime();
        if (OfflineStore.online(c)) {
            offlineSince = 0;
            return;
        }
        if (offlineSince == 0) {
            offlineSince = now;
            return;
        }
        if (now - offlineSince < OFFLINE_BEFORE_MS || !BoxShell.enabled(c)) return;
        if (triedAt != 0 && now - triedAt < AGAIN_EVERY_MS) return;
        triedAt = now;
        worker.execute(() -> {
            try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                String out = adb.shell("svc wifi enable; sleep 2; cmd wifi status 2>/dev/null | head -3", 20_000).trim();
                BoxJournal.note(c, "warn", "box-network", "אין אינטרנט כבר " + ((SystemClock.elapsedRealtime() - offlineSince) / 1000)
                    + " שניות: האפליקציה הדליקה את הרשת האלחוטית כגיבוי" + (out.isEmpty() ? "" : " (" + out.replace('\n', ' ') + ")"));
            } catch (Exception e) {
                Log.w(TAG, "Could not switch the Wi-Fi on: " + e.getMessage());
            }
        });
    }
}
