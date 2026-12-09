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
        // The system's own record of the screen and the apps in front, readable by the app from now on
        // without the command line (BoxEvidence.usage): the one grant an app cannot give itself.
        + "appops set com.ticnutai.bsr3synagogue.tv GET_USAGE_STATS allow >/dev/null 2>&1; "
        + "echo done";

    private static volatile boolean keptAwake = false;

    /** KEEP_AWAKE, once per start of the app, off the main thread; said in the box's journal. */
    static void keepAwake(Context context) {
        final Context c = context.getApplicationContext();
        if (keptAwake || !enabled(c)) return;
        keptAwake = true;
        worker.execute(() -> {
            try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                String out = adb.shell(KEEP_AWAKE, 30_000);
                if (out.contains("done")) BoxJournal.note(c, "info", "box-awake", "הגדרות השינה של הקופסה בוטלו (המתנה חסכונית, טיימרים, שומר מסך)");
                // What the box's settings are now, after the change (a line only where they differ from the last look).
                BoxEvidence.settings(c, true);
            } catch (Exception e) {
                keptAwake = false;
                Log.w(TAG, "Could not switch the box's sleep off: " + e.getMessage());
            }
        });
    }

    /** Called from the guard's tick: asks the server now and then, off the main thread, one question at a time. */
    static void tick(Context context) {
        Context c = context.getApplicationContext();
        if (!enabled(c)) return;
        long now = SystemClock.elapsedRealtime();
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
        if (url.isEmpty() || id.isEmpty() || !OfflineStore.online(c)) return;
        JSONObject who = new JSONObject().put("p_device_id", id).put("p_secret", secret);
        JSONArray commands = new JSONArray(post(url + "/rest/v1/rpc/tv_box_next", key, who.toString()));
        for (int i = 0; i < commands.length(); i++) {
            JSONObject command = commands.getJSONObject(i);
            long commandId = command.getLong("id");
            String line = command.getString("command");
            Log.i(TAG, "Command " + commandId + ": " + line);
            int exit = 1;
            String output;
            // A command that takes the box down cannot say so afterwards: said first.
            boolean goesDown = line.matches("(?s)^\\s*(reboot|svc power (reboot|shutdown)|am force-stop com\\.ticnutai\\.bsr3synagogue\\.tv)\\b.*");
            if (goesDown) report(url, key, who, commandId, 0, "נשלחה לקופסה");
            try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
                String raw = adb.shell(line + "\necho \"__shul_exit__:$?\"", COMMAND_TIMEOUT_MS);
                int mark = raw.lastIndexOf("__shul_exit__:");
                if (mark >= 0) {
                    try {
                        exit = Integer.parseInt(raw.substring(mark + 14).trim());
                    } catch (Exception ignored) {
                        exit = 1;
                    }
                    output = raw.substring(0, mark);
                } else {
                    output = raw;
                }
            } catch (LoopbackAdb.NotAllowed e) {
                output = "הקופסה עוד לא אישרה את המפתח של הלוח: צריך לאשר פעם אחת על המסך שלה";
            } catch (Exception e) {
                output = "הפקודה לא רצה: " + e.getMessage();
            }
            if (!goesDown) report(url, key, who, commandId, exit, output);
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
            NetWatch.serverReport(source, false, NetWatch.errClass(e), SystemClock.elapsedRealtime() - started);
            throw e;
        }
    }

    private static String send(String address, String key, String body) throws Exception {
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
     * still there to answer it.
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
