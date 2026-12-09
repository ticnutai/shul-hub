package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.os.Build;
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
    /** Guards offlineSince, tries and saidOn between the guard's tick and the worker. */
    private static final Object lock = new Object();
    private static volatile long offlineSince = 0;
    private static volatile long triedAt = 0;
    /** How many times the Wi-Fi was switched on in this outage: the first is said, the rest counted, the end said once. */
    private static volatile int tries = 0;
    /** Whether "the Wi-Fi is already on, and has no internet either" was said in this outage (said once, not counted). */
    private static volatile boolean saidOn = false;

    private NetFailover() {}

    /** From the guard's tick. */
    static void tick(Context context) {
        Context c = context.getApplicationContext();
        long now = SystemClock.elapsedRealtime();
        if (OfflineStore.online(c) && !vpnOverNothing(c)) {
            int n;
            boolean said;
            long since;
            synchronized (lock) {
                n = tries;
                said = saidOn;
                since = offlineSince;
                tries = 0;
                saidOn = false;
                offlineSince = 0;
                // A new outage gets its first try after its own minute and a half, not the last outage's five minutes.
                triedAt = 0;
            }
            if (n > 0 || said) {
                BoxJournal.note(c, "info", "box-network", "האינטרנט חזר" + (since > 0 ? " אחרי " + JournalStore.span(now - since) : "")
                    + (n > 0 ? "; בזמן הזה האפליקציה הדליקה את הרשת האלחוטית " + JournalStore.times(n) : ""), JournalStore.jsonOf("tries", n), 0);
            }
            return;
        }
        if (offlineSince == 0) {
            offlineSince = now;
            return;
        }
        if (now - offlineSince < OFFLINE_BEFORE_MS || !BoxShell.enabled(c)) return;
        if (triedAt != 0 && now - triedAt < AGAIN_EVERY_MS) return;
        triedAt = now;
        // Taken here, on the tick's thread: by the time the worker is done the outage may be over (or another begun).
        final long since = offlineSince;
        worker.execute(() -> {
            try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                // The state before switching, so the journal says "switched on" only when it was off
                // (wifi_on: 1 and 2 are on, 0 and 3 are off).
                String out = adb.shell("w=$(settings get global wifi_on); svc wifi enable; echo \"was=$w\"; sleep 2; "
                    + "cmd wifi status 2>/dev/null | head -3", 20_000).trim();
                String was = "";
                for (String line : out.split("\n")) {
                    line = line.trim();
                    if (line.startsWith("was=")) was = line.substring(4).trim();
                }
                boolean wasOn = "1".equals(was) || "2".equals(was);
                boolean first;
                synchronized (lock) {
                    if (offlineSince != since) return;
                    if (wasOn) {
                        first = !saidOn;
                        saidOn = true;
                    } else {
                        tries += 1;
                        first = tries == 1;
                    }
                }
                // One line at the start of the outage (the system's raw answer in the details only); the rest are counted.
                if (first) {
                    BoxJournal.note(c, "warn", "box-network", "אין אינטרנט כבר " + JournalStore.span(SystemClock.elapsedRealtime() - since)
                        + (wasOn ? "; הרשת האלחוטית כבר דלוקה, וגם דרכה אין אינטרנט" : ": האפליקציה הדליקה את הרשת האלחוטית כגיבוי"),
                        JournalStore.jsonOf("raw", out), 0);
                }
            } catch (Exception e) {
                Log.w(TAG, "Could not switch the Wi-Fi on: " + e.getMessage());
            }
        });
    }

    /**
     * Under the private network (Tailscale) the default network is the private network itself, which Android
     * marks as working without checking - so "online" there says nothing of the cable or the Wi-Fi beneath it.
     * Then the answer is theirs: true when neither reaches the internet by Android's own check. Elsewhere false,
     * and the default network's answer stands as before.
     */
    @SuppressWarnings("deprecation")
    private static boolean vpnOverNothing(Context c) {
        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
            Network active = cm.getActiveNetwork();
            NetworkCapabilities ac = active == null ? null : cm.getNetworkCapabilities(active);
            if (ac == null || !ac.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) return false;
            for (Network n : cm.getAllNetworks()) {
                NetworkCapabilities caps = cm.getNetworkCapabilities(n);
                if (caps == null || caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN)) continue;
                if (!caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) && !caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI)) continue;
                if (caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return false;
            }
            return true;
        } catch (Exception e) {
            return false;
        }
    }
}
