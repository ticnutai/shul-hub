package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.net.ConnectivityManager;
import android.net.Network;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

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
 * This one is kept by the app's service (BoardGuard), which runs whether the
 * board is in front or not: the box going to sleep and waking (and, where the
 * box's command line is open to the app, the reason Android itself gives),
 * shutting down, the network going and coming back, the TV at the other end
 * of the cable, another app over the board and the board brought back.
 *
 * Each line is kept on the box first - a box that is about to lose its
 * network or its power has no time to send anything - and sent to the
 * screen's log on the server (tv_log, the same list the gabbai's page shows)
 * whenever there is internet.
 */
final class BoxJournal {

    private static final String TAG = "ShulHubTvJournal";
    private static final String FILE = "box-journal.json";
    private static final int MAX_KEPT = 300;
    private static final long SEND_EVERY_MS = 30_000L;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final Object lock = new Object();
    private static JSONArray pending;
    private static volatile long sentAt = 0;
    private static volatile long asleepSince = 0;
    private static volatile long offlineSince = 0;
    private static BroadcastReceiver receiver;
    private static ConnectivityManager.NetworkCallback networkCallback;

    private BoxJournal() {}

    /* ------------------------------------------------------------- lines -- */

    private static String nowIso() {
        SimpleDateFormat f = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        f.setTimeZone(TimeZone.getTimeZone("UTC"));
        return f.format(new Date());
    }

    private static File file(Context c) {
        return new File(c.getApplicationContext().getFilesDir(), FILE);
    }

    private static JSONArray load(Context c) {
        try {
            File f = file(c);
            if (!f.exists()) return new JSONArray();
            byte[] bytes = new byte[(int) f.length()];
            try (FileInputStream in = new FileInputStream(f)) {
                int at = 0;
                while (at < bytes.length) {
                    int n = in.read(bytes, at, bytes.length - at);
                    if (n < 0) break;
                    at += n;
                }
            }
            return new JSONArray(new String(bytes, StandardCharsets.UTF_8));
        } catch (Exception e) {
            return new JSONArray();
        }
    }

    private static void save(Context c) {
        try {
            File target = file(c), part = new File(target.getPath() + ".part");
            try (OutputStream out = new FileOutputStream(part)) {
                out.write(pending.toString().getBytes(StandardCharsets.UTF_8));
            }
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            //noinspection ResultOfMethodCallIgnored
            part.renameTo(target);
        } catch (Exception e) {
            Log.w(TAG, "Could not keep the journal: " + e.getMessage());
        }
    }

    /** One line: kept on the box at once, sent when there is internet. `level`: info, warn or error. */
    static void note(Context context, String level, String kind, String message) {
        Context c = context.getApplicationContext();
        Log.i(TAG, kind + ": " + message);
        synchronized (lock) {
            try {
                if (pending == null) pending = load(c);
                JSONObject line = new JSONObject().put("at", nowIso()).put("level", level).put("kind", kind).put("message", message)
                    .put("details", new JSONObject().put("source", "box").put("uptimeMin", SystemClock.elapsedRealtime() / 60_000));
                pending.put(line);
                // A box cut off for weeks keeps the newest lines, not all of them.
                while (pending.length() > MAX_KEPT) pending.remove(0);
                save(c);
            } catch (Exception e) {
                Log.w(TAG, "Could not write the line: " + e.getMessage());
            }
        }
    }

    /** From the guard's tick: sends what is kept, now and then, off the main thread. */
    static void tick(Context context) {
        long now = SystemClock.elapsedRealtime();
        if (sentAt != 0 && now - sentAt < SEND_EVERY_MS) return;
        sentAt = now;
        Context c = context.getApplicationContext();
        worker.execute(() -> send(c));
    }

    private static void send(Context c) {
        JSONArray batch;
        synchronized (lock) {
            if (pending == null) pending = load(c);
            if (pending.length() == 0) return;
            try {
                batch = new JSONArray(pending.toString());
            } catch (Exception e) {
                return;
            }
        }
        String[] who = BoxShell.identity(c);
        if (who == null || !OfflineStore.online(c)) return;
        try {
            JSONObject body = new JSONObject().put("p_device_id", who[2]).put("p_secret", who[3]).put("p_events", batch);
            HttpURLConnection http = (HttpURLConnection) new URL(who[0] + "/rest/v1/rpc/tv_log").openConnection();
            try {
                http.setConnectTimeout(15_000);
                http.setReadTimeout(30_000);
                http.setRequestMethod("POST");
                http.setDoOutput(true);
                http.setRequestProperty("Content-Type", "application/json");
                http.setRequestProperty("apikey", who[1]);
                http.setRequestProperty("Authorization", "Bearer " + who[1]);
                try (OutputStream out = http.getOutputStream()) {
                    out.write(body.toString().getBytes(StandardCharsets.UTF_8));
                }
                int status = http.getResponseCode();
                if (status < 200 || status >= 300) throw new Exception("the server answered " + status);
            } finally {
                http.disconnect();
            }
            synchronized (lock) {
                // Only what was sent goes; lines written meanwhile stay for the next time.
                for (int i = 0; i < batch.length() && pending.length() > 0; i++) pending.remove(0);
                save(c);
            }
        } catch (Exception e) {
            Log.w(TAG, "The journal was not sent (kept for later): " + e.getMessage());
        }
    }

    /* ------------------------------------------------------------ events -- */

    private static String minutes(long ms) {
        long m = Math.max(0, ms / 60_000);
        if (m < 2) return Math.max(0, ms / 1000) + " שניות";
        return m >= 120 ? (m / 60) + " שעות ו-" + (m % 60) + " דקות" : m + " דקות";
    }

    /** Android's own word for why the box went to sleep or woke, in the gabbai's language (and the word itself beside it). */
    static String reason(String raw) {
        if (raw == null) return "";
        String r = raw.toLowerCase(Locale.US);
        String he = r.contains("inattentive") ? "זמן רב בלי נגיעה בשלט"
            : r.contains("timeout") ? "חוסר פעילות"
            : r.contains("power_button") || r.contains("power button") ? "כפתור הכיבוי בשלט"
            : r.contains("hdmi") ? "הטלוויזיה (דרך כבל המסך)"
            : r.contains("sleep_button") ? "כפתור השינה בשלט"
            : r.contains("device_admin") ? "מדיניות המכשיר"
            : r.contains("application") ? "אפליקציה"
            : r.contains("plugged") ? "חיבור חשמל"
            : r.contains("gesture") || r.contains("wake_key") || r.contains("key") ? "לחיצה בשלט"
            : "";
        return he.isEmpty() ? raw.trim() : he + " (" + raw.trim() + ")";
    }

    /** What Android says about the last sleep and wake, where the box's command line is open to the app; "" otherwise. */
    private static String powerStory(Context c, boolean ofSleep) {
        if (!BoxShell.enabled(c)) return "";
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            String raw = adb.shell("dumpsys power | grep -iE 'LastSleepReason|LastGlobalSleepReason|LastWakeReason|LastGlobalWakeReason' | head -4", 15_000);
            StringBuilder story = new StringBuilder();
            for (String line : raw.split("\n")) {
                String l = line.trim();
                int eq = l.indexOf('=');
                if (eq < 0) continue;
                String value = l.substring(eq + 1).trim();
                if (value.isEmpty()) continue;
                boolean sleep = l.toLowerCase(Locale.US).contains("sleep");
                // Each moment its own reason: a box that wakes is not told again why it slept.
                if (sleep != ofSleep) continue;
                String part = (sleep ? "סיבת השינה: " : "סיבת ההתעוררות: ") + reason(value);
                if (story.indexOf(part) < 0) story.append(story.length() > 0 ? "; " : "").append(part);
            }
            return story.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** What is in front of the board, where the box's command line is open to the app; "" otherwise. */
    static String whatIsInFront(Context c) {
        if (!BoxShell.enabled(c)) return "";
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            String raw = adb.shell("dumpsys activity activities | grep -m1 -E 'topResumedActivity|ResumedActivity'", 15_000);
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("([a-zA-Z0-9_.]+)/[a-zA-Z0-9_.$]+").matcher(raw);
            return m.find() ? m.group(1) : "";
        } catch (Exception e) {
            return "";
        }
    }

    /** A name a gabbai knows for what came up over the board. */
    private static String appName(String pkg) {
        String p = pkg.toLowerCase(Locale.US);
        if (p.contains("youtube")) return "אפליקציית הסרטונים (" + pkg + ")";
        if (p.contains("settings")) return "ההגדרות של הקופסה (" + pkg + ")";
        if (p.contains("vending")) return "החנות (" + pkg + ")";
        if (p.contains("tailscale")) return "אפליקציית הרשת הפרטית (" + pkg + ")";
        if (p.contains("systemui") || p.contains("permissioncontroller") || p.contains("vpndialogs")) return "חלון של המערכת (" + pkg + ")";
        if (p.contains("netflix") || p.contains("amazon") || p.contains("disney")) return "אפליקציית סרטים (" + pkg + ")";
        if (p.contains("launcher")) return "מסך הבית של הקופסה (" + pkg + ")";
        return pkg;
    }

    /** Something else came up over the board (from the guard): said, with what it is where that can be known. */
    static void boardCovered(Context context) {
        final Context c = context.getApplicationContext();
        worker.execute(() -> {
            String pkg = whatIsInFront(c);
            note(c, "warn", "box-covered", pkg.isEmpty() || pkg.equals(c.getPackageName())
                ? "משהו אחר עלה על המסך במקום הלוח"
                : "על המסך עלה במקום הלוח: " + appName(pkg));
        });
    }

    /** Starts listening, from the guard's service. Safe to call again. */
    static synchronized void start(Context context) {
        final Context c = context.getApplicationContext();
        if (receiver != null) return;
        long up = SystemClock.elapsedRealtime();
        note(c, "info", "box-start", up < 5 * 60_000
            ? "הקופסה הודלקה או הופעלה מחדש לפני " + minutes(up) + ", והאפליקציה עלתה"
            : "האפליקציה עלתה (הקופסה פועלת כבר " + minutes(up) + ")");

        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context ctx, Intent intent) {
                String action = intent == null ? null : intent.getAction();
                if (action == null) return;
                if (Intent.ACTION_SCREEN_OFF.equals(action)) {
                    asleepSince = System.currentTimeMillis();
                    note(c, "warn", "box-sleep", "הקופסה נכנסה למצב שינה (המסך שלה כבה)");
                    // The reason, asked at once: in a moment the box may be too deep asleep to answer.
                    worker.execute(() -> {
                        String story = powerStory(c, true);
                        if (!story.isEmpty()) note(c, "warn", "box-sleep-reason", story);
                    });
                } else if (Intent.ACTION_SCREEN_ON.equals(action)) {
                    long since = asleepSince;
                    asleepSince = 0;
                    note(c, "info", "box-wake", since > 0
                        ? "הקופסה התעוררה אחרי " + minutes(System.currentTimeMillis() - since) + " של שינה"
                        : "הקופסה התעוררה");
                    worker.execute(() -> {
                        String story = powerStory(c, false);
                        if (!story.isEmpty()) note(c, "info", "box-wake-reason", story);
                    });
                } else if (Intent.ACTION_SHUTDOWN.equals(action)) {
                    note(c, "warn", "box-shutdown", "הקופסה נכבית או מופעלת מחדש");
                } else if ("android.intent.action.HDMI_PLUGGED".equals(action)) {
                    // How things stood when the app came up is not something that happened.
                    if (isInitialStickyBroadcast()) return;
                    boolean plugged = intent.getBooleanExtra("state", true);
                    note(c, plugged ? "info" : "warn", "box-screen-cable", plugged
                        ? "הטלוויזיה מחוברת ופעילה (כבל המסך)"
                        : "הטלוויזיה כבתה או שכבל המסך נותק");
                }
            }
        };
        try {
            IntentFilter filter = new IntentFilter();
            filter.addAction(Intent.ACTION_SCREEN_OFF);
            filter.addAction(Intent.ACTION_SCREEN_ON);
            filter.addAction(Intent.ACTION_SHUTDOWN);
            filter.addAction("android.intent.action.HDMI_PLUGGED");
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) c.registerReceiver(receiver, filter, Context.RECEIVER_EXPORTED);
            else c.registerReceiver(receiver, filter);
        } catch (Exception e) {
            Log.w(TAG, "Could not listen to the box: " + e.getMessage());
        }

        try {
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
                networkCallback = new ConnectivityManager.NetworkCallback() {
                    /** Which way the box is on the internet now - the cable or the Wi-Fi - said when it changes. */
                    private String way = "";

                    @Override
                    public void onAvailable(Network network) {
                        long since = offlineSince;
                        offlineSince = 0;
                        if (since > 0) note(c, "info", "box-network", "הרשת חזרה אחרי " + minutes(System.currentTimeMillis() - since));
                    }

                    @Override
                    public void onCapabilitiesChanged(Network network, android.net.NetworkCapabilities caps) {
                        String now = caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_ETHERNET) ? "כבל הרשת"
                            : caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_WIFI) ? "הרשת האלחוטית"
                            : caps.hasTransport(android.net.NetworkCapabilities.TRANSPORT_VPN) ? "הרשת הפרטית"
                            : "חיבור אחר";
                        if (!caps.hasCapability(android.net.NetworkCapabilities.NET_CAPABILITY_VALIDATED)) return;
                        if (now.equals(way)) return;
                        boolean first = way.isEmpty();
                        way = now;
                        note(c, first ? "info" : "warn", "box-network", first ? "הקופסה מחוברת לאינטרנט דרך " + now : "הקופסה עברה לאינטרנט דרך " + now);
                    }

                    @Override
                    public void onLost(Network network) {
                        if (offlineSince == 0) {
                            offlineSince = System.currentTimeMillis();
                            note(c, "warn", "box-network", "הרשת נפלה: לקופסה אין חיבור");
                        }
                    }
                };
                cm.registerDefaultNetworkCallback(networkCallback);
            }
        } catch (Exception e) {
            Log.w(TAG, "Could not listen to the network: " + e.getMessage());
        }
    }
}
