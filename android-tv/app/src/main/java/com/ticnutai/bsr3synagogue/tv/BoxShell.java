package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicBoolean;

/**
 * The box, commanded from anywhere (אפי קפיטל, 9.12.2026).
 *
 * The remote's YouTube button put YouTube over the board and the box then went
 * to sleep; from outside the building there was no way to it at all. The
 * board's ordinary commands reach the board's PAGE, and a page that is hidden
 * or paused hears nothing - nor could it wake a box if it did.
 *
 * So the app itself asks the server, every little while, for commands meant
 * for this box (tv_box_commands: written by the platform's administrator and
 * by nobody else, handed only to the box that proves it is the one), runs
 * each through the box's own command line (LoopbackAdb) and sends back what it
 * printed. It asks from the guard's service (BoardGuard), which runs whether
 * the board is in front or not, awake or not.
 *
 * It is the whole box, so it is off until somebody who is AT the box turns it
 * on, once, over ADB -
 *   adb shell am broadcast -n com.ticnutai.bsr3synagogue.tv/.BoxShell\$Switch \
 *     -a com.ticnutai.bsr3synagogue.tv.BOX_SHELL --ez on true
 * (scripts/tv-control.mjs remote on) - and allows the app's key on the screen.
 * A box where that was never done asks the server nothing and runs nothing.
 */
final class BoxShell {

    private static final String TAG = "ShulHubTvBoxShell";
    private static final String PREFS = "box_shell";
    private static final long EVERY_MS = 15_000L;
    private static final int COMMAND_TIMEOUT_MS = 120_000;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static final AtomicBoolean busy = new AtomicBoolean(false);
    private static volatile long askedAt = 0;

    private BoxShell() {}

    private static SharedPreferences prefs(Context c) {
        return c.getApplicationContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context c) {
        return prefs(c).getBoolean("on", false);
    }

    /**
     * Who this box is to the server, from the board's page (which holds it):
     * {url, key, id, secret}. Kept only for the server this app was built for.
     */
    static void link(Context c, String json) {
        try {
            JSONObject o = new JSONObject(json);
            String url = o.optString("url", ""), key = o.optString("key", ""), id = o.optString("id", ""), secret = o.optString("secret", "");
            Uri u = Uri.parse(url);
            String host = u.getHost();
            boolean ours = "https".equals(u.getScheme()) && host != null
                && (host.endsWith(".lovable.cloud") || host.endsWith(".supabase.co"));
            if (!ours || key.length() < 20 || id.length() < 30 || secret.length() < 32) return;
            prefs(c).edit().putString("url", "https://" + host).putString("key", key).putString("id", id).putString("secret", secret).apply();
        } catch (Exception ignored) {
            // A page that says nothing useful: the box stays as it was.
        }
    }

    /** {url, key, id, secret} as the page gave them, or null when it has not yet. */
    static String[] identity(Context c) {
        SharedPreferences p = prefs(c);
        String url = p.getString("url", ""), key = p.getString("key", ""), id = p.getString("id", ""), secret = p.getString("secret", "");
        return url.isEmpty() || key.isEmpty() || id.isEmpty() || secret.isEmpty() ? null : new String[] { url, key, id, secret };
    }

    /**
     * What keeps the box awake - the same list as scripts/tv-control.mjs (nosleep). Android 13+ on a TV
     * puts apps in "low power standby" when the screen is off: no network, no wake locks - the guard that
     * wakes the box, and these very commands, cut off with it. Then the TV's own timers, the screensaver,
     * and HDMI-CEC (the box's sleep switching the TV off). Applied at every start of the app where the
     * box's commands are on, so that a firmware update that puts a timer back does not undo it.
     */
    static final String KEEP_AWAKE =
        "settings put global low_power_standby_enabled 0; "
        + "settings put secure attentive_timeout -1; "
        + "settings put secure sleep_timeout -1; "
        + "settings put system screen_off_timeout 2147483647; "
        + "settings put global stay_on_while_plugged_in 7; "
        + "settings put secure screensaver_enabled 0; "
        // The Wi-Fi kept on beside the cable, for Android to move to when the cable stops reaching the internet (NetFailover).
        + "svc wifi enable; "
        + "cmd hdmi_control cec_setting set power_control_mode none >/dev/null 2>&1; "
        + "cmd hdmi_control cec_setting set power_state_change_on_active_source_lost none >/dev/null 2>&1; "
        // No power saving of any kind (10.12.2026): battery saver, the system's deep sleep (doze), and every limit on
        // the board in the background.
        + "settings put global low_power 0; "
        + "dumpsys deviceidle disable >/dev/null 2>&1; "
        + "dumpsys deviceidle whitelist +com.ticnutai.bsr3synagogue.tv >/dev/null 2>&1; "
        + "am set-standby-bucket com.ticnutai.bsr3synagogue.tv active >/dev/null 2>&1; "
        + "cmd appops set com.ticnutai.bsr3synagogue.tv RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1; "
        // The system's own record of the screen and the apps in front, readable by the app from now on
        // without the command line (BoxEvidence.usage): the one grant an app cannot give itself.
        + "appops set com.ticnutai.bsr3synagogue.tv GET_USAGE_STATS allow >/dev/null 2>&1; "
        + "echo done";

    private static volatile boolean keptAwake = false;
    /** When KEEP_AWAKE was last tried (time since boot): one that failed is tried again now and then (tick). */
    private static volatile long keepAwakeTriedAt = 0;
    private static final long KEEP_AWAKE_RETRY_MS = 5 * 60_000L;
    private static volatile boolean keyNotAllowedSaid = false;
    /** While Android says there is no internet, the server is still asked - this seldom (its check may be what is broken). */
    private static final long OFFLINE_ASK_MS = 3 * 60_000L;
    private static volatile long offlineAskedAt = 0;

    /** KEEP_AWAKE, once per start of the app, off the main thread; said in the box's journal. */
    static void keepAwake(Context context) {
        final Context c = context.getApplicationContext();
        if (keptAwake || !enabled(c)) return;
        keptAwake = true;
        keepAwakeTriedAt = SystemClock.elapsedRealtime();
        worker.execute(() -> {
            try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                String out = adb.shell(KEEP_AWAKE, 30_000);
                if (out.contains("done")) BoxJournal.note(c, "info", "box-awake", "הגדרות השינה של הקופסה בוטלו (המתנה חסכונית, טיימרים, שומר מסך)");
                // What the box's settings are now, after the change (a line only where they differ from the last look).
                BoxEvidence.settings(c, true);
            } catch (Throwable e) {
                keptAwake = false;
                Log.w(TAG, "Could not switch the box's sleep off: " + e.getMessage());
                if (e instanceof LoopbackAdb.NotAllowed && !keyNotAllowedSaid) {
                    keyNotAllowedSaid = true;
                    try {
                        BoxJournal.note(c, "warn", "box-awake", "הגדרות השינה של הקופסה עוד לא בוטלו: הקופסה עוד לא אישרה את המפתח של הלוח (צריך לאשר פעם אחת על המסך שלה, ולסמן \"תמיד\"). האפליקציה תנסה שוב כל כמה דקות");
                    } catch (Throwable ignored) {
                        // Said in the system's log above.
                    }
                }
            }
        });
    }

    /** Called from the guard's tick: asks the server now and then, off the main thread, one question at a time. */
    static void tick(Context context) {
        Context c = context.getApplicationContext();
        if (!enabled(c)) return;
        long now = SystemClock.elapsedRealtime();
        // The box's sleep switched off once its key is allowed - also when that happened after this start.
        if (!keptAwake && now - keepAwakeTriedAt > KEEP_AWAKE_RETRY_MS) keepAwake(c);
        if (askedAt != 0 && now - askedAt < EVERY_MS) return;
        if (!busy.compareAndSet(false, true)) return;
        askedAt = now;
        worker.execute(() -> {
            try {
                ask(c);
            } catch (Exception e) {
                Log.w(TAG, "Could not ask for commands: " + e.getMessage());
            } finally {
                busy.set(false);
            }
        });
    }

    private static void ask(Context c) throws Exception {
        SharedPreferences p = prefs(c);
        String url = p.getString("url", ""), key = p.getString("key", ""), id = p.getString("id", ""), secret = p.getString("secret", "");
        if (url.isEmpty() || id.isEmpty()) return;
        if (!OfflineStore.online(c)) {
            // Android's own check says there is no internet - it may be what is broken (a filtered network that
            // still reaches the server), as the journal knows: asked all the same, seldom.
            long now = SystemClock.elapsedRealtime();
            if (offlineAskedAt != 0 && now - offlineAskedAt < OFFLINE_ASK_MS) return;
            offlineAskedAt = now;
        }
        JSONObject who = new JSONObject().put("p_device_id", id).put("p_secret", secret);
        JSONArray commands = new JSONArray(post(url + "/rest/v1/rpc/tv_box_next", key, who.toString()));
        for (int i = 0; i < commands.length(); i++) {
            JSONObject command = commands.getJSONObject(i);
            long commandId = command.getLong("id");
            String line = command.getString("command");
            Log.i(TAG, "Command " + commandId + ": " + line);
            int exit = 1;
            String output;
            // A command that takes the box down cannot say so afterwards: said first - once the box's command
            // line is known to be there, or a restart that never happened would be told as sent.
            boolean goesDown = line.matches("(?s)^\\s*(reboot|svc power (reboot|shutdown)|am force-stop com\\.ticnutai\\.bsr3synagogue\\.tv)\\b.*");
            // The box itself going down (not the app's own force-stop): a plain `reboot` gives the app no word of
            // it, so the next start would read it as a power cut - the request is written down first (BoxStamp).
            boolean restart = goesDown && !line.matches("(?s)^\\s*am force-stop\\b.*");
            boolean said = false, connected = false;
            try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                connected = true;
                if (goesDown) {
                    if (restart) BoxStamp.restartAsked(c, line.matches("(?s)^\\s*(svc power shutdown|reboot\\s+-p)\\b.*") ? "shutdown" : "reboot");
                    report(url, key, who, commandId, 0, "נשלחה לקופסה");
                    said = true;
                }
                // A wake pressed from afar: the screen coming on is told as this command, not as someone at the remote.
                if (line.contains("KEYCODE_WAKEUP")) BoxEvidence.injectedWake(false);
                String raw = adb.shell(line + "\necho \"__shul_exit__:$?\"", COMMAND_TIMEOUT_MS);
                int mark = raw.lastIndexOf("__shul_exit__:");
                boolean failed = false;
                if (mark >= 0) {
                    try {
                        exit = Integer.parseInt(raw.substring(mark + 14).trim());
                        // A plain error (permission denied, unknown option) - not a death by signal (128 and
                        // up), which is what the box's own shutdown does to the command.
                        failed = exit > 0 && exit < 128;
                    } catch (Exception ignored) {
                        exit = 1;
                    }
                    output = raw.substring(0, mark);
                } else {
                    output = raw;
                }
                // The restart command came back with a real error while the box stayed up: it is not going
                // down after all. No exit mark (the shutdown closed the line first) or a signal leaves the
                // request standing - it holds for ASKED_MS only.
                if (restart && failed) BoxStamp.restartNotDone(c);
            } catch (LoopbackAdb.NotAllowed e) {
                output = "הקופסה עוד לא אישרה את המפתח של הלוח: צריך לאשר פעם אחת על המסך שלה";
            } catch (LoopbackAdb.TimedOut e) {
                output = "הפקודה רצה יותר משתי דקות ולא הסתיימה"
                    + (e.partial.trim().isEmpty() ? "" : ". מה שהיא הדפיסה עד אז:\n" + e.partial);
            } catch (java.net.ConnectException e) {
                Log.w(TAG, "Command " + commandId + ": the box's command line refused the connection: " + e.getMessage());
                output = "לא היה אפשר להריץ את הפקודה: שורת הפקודה של הקופסה לא מקבלת חיבור (כנראה ניפוי הבאגים ברשת כבוי, למשל אחרי הפעלה מחדש של הקופסה)";
            } catch (Exception e) {
                Log.w(TAG, "Command " + commandId + " failed: " + e.getMessage());
                output = connected
                    ? "הקשר עם שורת הפקודה של הקופסה נותק באמצע הפקודה, ולכן לא ידוע אם היא הסתיימה"
                    : "לא היה אפשר להריץ את הפקודה: תקלה בחיבור לשורת הפקודה של הקופסה";
            }
            // A command already said as sent is not said again (the server keeps the first answer only).
            if (!said) report(url, key, who, commandId, exit, output);
        }
    }

    private static void report(String url, String key, JSONObject who, long id, int exit, String output) {
        try {
            JSONObject body = new JSONObject(who.toString()).put("p_id", id).put("p_exit", exit).put("p_output", output);
            post(url + "/rest/v1/rpc/tv_box_result", key, body.toString());
        } catch (Exception e) {
            Log.w(TAG, "Could not send back the answer of command " + id + ": " + e.getMessage());
        }
    }

    private static String post(String address, String key, String body) throws Exception {
        return post("commands", address, key, body);
    }

    /**
     * A request to the board's server; every one of them also tells NetWatch whether the server answered
     * (`source`: commands, journal, beat), which is how the journal knows "there is a network, and the
     * server is not there".
     */
    static String post(String source, String address, String key, String body) throws Exception {
        long started = SystemClock.elapsedRealtime();
        try {
            String answer = send(address, key, body);
            NetWatch.serverReport(source, true, "", SystemClock.elapsedRealtime() - started);
            return answer;
        } catch (Exception e) {
            // A 4xx is the server answering ("this request is wrong"), not the server missing.
            boolean answered = e instanceof NetWatch.HttpError && ((NetWatch.HttpError) e).status >= 400 && ((NetWatch.HttpError) e).status < 500;
            NetWatch.serverReport(source, answered, answered ? "" : NetWatch.errClass(e), SystemClock.elapsedRealtime() - started);
            throw e;
        }
    }

    /**
     * The database cannot keep the "zero" character (\u0000) in any text: one such character anywhere in a
     * request - a line of the journal, a command's output, a name read from the box - makes the server refuse
     * the whole request (22P05), and the box would send the same request again forever. Removed from every
     * request; an escaped backslash before it ("\\u0000", the six letters themselves) is left alone.
     */
    static String clean(String body) {
        return body.indexOf("\\u0000") < 0 ? body : body.replaceAll("(?<!\\\\)((?:\\\\\\\\)*)\\\\u0000", "$1");
    }

    private static String send(String address, String key, String body) throws Exception {
        body = clean(body);
        HttpURLConnection http = (HttpURLConnection) new URL(address).openConnection();
        try {
            http.setConnectTimeout(15_000);
            http.setReadTimeout(30_000);
            http.setRequestMethod("POST");
            http.setDoOutput(true);
            http.setRequestProperty("Content-Type", "application/json");
            http.setRequestProperty("apikey", key);
            http.setRequestProperty("Authorization", "Bearer " + key);
            try (OutputStream out = http.getOutputStream()) {
                out.write(body.getBytes(StandardCharsets.UTF_8));
            }
            int status = http.getResponseCode();
            InputStream in = status >= 200 && status < 300 ? http.getInputStream() : http.getErrorStream();
            ByteArrayOutputStream text = new ByteArrayOutputStream();
            if (in != null) {
                byte[] buffer = new byte[8192];
                int n;
                while ((n = in.read(buffer)) > 0) text.write(buffer, 0, n);
                in.close();
            }
            String answer = new String(text.toByteArray(), StandardCharsets.UTF_8);
            if (status < 200 || status >= 300) throw new NetWatch.HttpError(status, answer.length() > 300 ? answer.substring(0, 300) : answer);
            return answer.isEmpty() ? "[]" : answer;
        } finally {
            http.disconnect();
        }
    }

    /**
     * On, or off - by somebody at the box (only ADB may send it: the shell
     * holds DUMP, no app does). Turned on, the app's key is offered to the box
     * at once, so that the "allow?" question comes up while that somebody is
     * still there to answer it - and the guard leaves it on the screen for a
     * few minutes (LoopbackAdb.askingToAllow), also after the wait here ends:
     * "always" still saves the key, and the sleep settings follow (tick).
     */
    public static final class Switch extends BroadcastReceiver {
        static final String ACTION = "com.ticnutai.bsr3synagogue.tv.BOX_SHELL";

        @Override
        public void onReceive(Context context, Intent intent) {
            if (intent == null || !ACTION.equals(intent.getAction())) return;
            boolean on = intent.getBooleanExtra("on", false);
            Context c = context.getApplicationContext();
            BoardApp.markVia("command");
            prefs(c).edit().putBoolean("on", on).apply();
            keptAwake = false;
            Log.i(TAG, on ? "Commands from the server: on" : "Commands from the server: off");
            if (!on) return;
            BoardGuard.start(c);
            final PendingResult pending = goAsync();
            worker.execute(() -> {
                try (LoopbackAdb adb = LoopbackAdb.connect(c, 8_000)) {
                    Log.i(TAG, "The box allows the board's key: " + adb.shell("echo ok", 10_000).trim());
                    keepAwake(c);
                } catch (LoopbackAdb.NotAllowed e) {
                    Log.w(TAG, "The box asks whether to allow the board's key: answer on its screen, and tick 'always'");
                } catch (Exception e) {
                    Log.w(TAG, "The box's command line is out of reach: " + e.getMessage());
                } finally {
                    pending.finish();
                }
            });
        }
    }
}
