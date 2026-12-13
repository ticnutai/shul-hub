package com.ticnutai.bsr3synagogue.tv;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.os.storage.StorageManager;
import android.os.storage.StorageVolume;
import android.util.Base64;
import android.util.Log;
import android.widget.Toast;

import org.json.JSONObject;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * A box that lost its Wi-Fi, brought back with a disk-on-key (the user, 13.12.2026, after the Xiaomi of
 * נתיב מאיר lost its saved network and could not be reached by any means: "if debugging can read, why
 * can't it read a disk-on-key that would open it").
 *
 * Android never runs anything from a disk-on-key by itself, and on a box in kiosk mode nothing but the
 * board is left to open one. So the board looks: when a disk-on-key is plugged in, and it has a file
 * named wifi.txt (or רשת.txt) at its top, the first line is the network's name and the second its
 * password (none for an open network; "שם:" / "סיסמה:" in front of them are allowed too). The box is
 * connected to that network through its own command line (an app may not add a network itself since
 * Android 10), and the TV says what happened. Read once per plug-in: to try again, take it out and put it
 * back. The password is never written to the journal.
 */
final class UsbWifi {

    private static final String TAG = "ShulHubTvUsbWifi";
    private static final long EVERY_MS = 10_000L;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    /** The disks seen and already read in this plug-in (a disk taken out is forgotten, so putting it back reads it again). */
    private static final Set<String> handled = new HashSet<>();
    private static volatile long lookedAt = 0;

    private UsbWifi() {}

    /** The network in a file: {name, password} (password "" for an open network), or null when there is none. */
    static String[] parse(byte[] raw) {
        if (raw == null || raw.length == 0) return null;
        String text;
        if (raw.length >= 2 && (raw[0] & 0xff) == 0xff && (raw[1] & 0xff) == 0xfe) {
            text = new String(raw, 2, raw.length - 2, StandardCharsets.UTF_16LE);
        } else if (raw.length >= 2 && (raw[0] & 0xff) == 0xfe && (raw[1] & 0xff) == 0xff) {
            text = new String(raw, 2, raw.length - 2, StandardCharsets.UTF_16BE);
        } else if (raw.length >= 3 && (raw[0] & 0xff) == 0xef && (raw[1] & 0xff) == 0xbb && (raw[2] & 0xff) == 0xbf) {
            text = new String(raw, 3, raw.length - 3, StandardCharsets.UTF_8);
        } else {
            text = new String(raw, StandardCharsets.UTF_8);
        }
        String name = null;
        String password = null;
        List<String> plain = new ArrayList<>();
        for (String line : text.split("\\r?\\n|\\r")) {
            String l = line.replace("\u0000", "").trim();
            if (l.isEmpty()) continue;
            String value = after(l, new String[] {"שם הרשת", "שם", "רשת", "ssid", "name", "wifi", "network"});
            if (value != null) {
                name = value;
                continue;
            }
            value = after(l, new String[] {"סיסמה", "סיסמא", "password", "pass", "קוד"});
            if (value != null) {
                password = value;
                continue;
            }
            plain.add(l);
        }
        int next = 0;
        if (name == null && next < plain.size()) name = plain.get(next++);
        if (password == null && next < plain.size()) password = plain.get(next);
        if (name == null || name.isEmpty()) return null;
        return new String[] {name, password == null ? "" : password};
    }

    /** The value after a label at the start of the line ("שם: ..." / "password=..."), or null when it has none. */
    private static String after(String line, String[] labels) {
        String lower = line.toLowerCase(java.util.Locale.ROOT);
        for (String label : labels) {
            if (!lower.startsWith(label)) continue;
            String rest = line.substring(label.length()).trim();
            if (rest.startsWith(":") || rest.startsWith("=")) return rest.substring(1).trim();
        }
        return null;
    }

    /** A value inside single quotes for the box's command line. */
    static String quoted(String s) {
        return "'" + s.replace("'", "'\\''") + "'";
    }

    /** From the guard's tick: a disk-on-key just plugged in is read, off the main thread. */
    static void tick(Context context) {
        final Context c = context.getApplicationContext();
        listen(c);
        long now = SystemClock.elapsedRealtime();
        if (lookedAt != 0 && now - lookedAt < EVERY_MS) return;
        lookedAt = now;
        List<String[]> disks = disks(c);
        Set<String> present = new HashSet<>();
        for (String[] d : disks) present.add(d[0]);
        synchronized (handled) {
            handled.retainAll(present);
            for (String[] d : disks) {
                if (handled.contains(d[0])) continue;
                handled.add(d[0]);
                final String dir = d[1];
                worker.execute(() -> read(c, dir));
            }
        }
    }

    private static volatile boolean listening = false;

    /**
     * Android's word that a disk was plugged in: a disk taken out and put back between two looks (quicker
     * than the look's ten seconds) would otherwise seem never to have left, and not be read again.
     */
    private static void listen(Context c) {
        if (listening) return;
        listening = true;
        try {
            IntentFilter f = new IntentFilter(Intent.ACTION_MEDIA_MOUNTED);
            f.addDataScheme("file");
            BroadcastReceiver r = new BroadcastReceiver() {
                @Override
                public void onReceive(Context context, Intent intent) {
                    synchronized (handled) {
                        handled.clear();
                    }
                    lookedAt = 0;
                }
            };
            // A broadcast only the system may send; "exported" is what lets it reach a receiver registered here.
            if (Build.VERSION.SDK_INT >= 33) c.registerReceiver(r, f, Context.RECEIVER_EXPORTED);
            else c.registerReceiver(r, f);
        } catch (Throwable t) {
            Log.w(TAG, "Could not listen for disks: " + t.getMessage());
        }
    }

    /** The disks-on-key plugged in and ready: {its id, its folder}. */
    private static List<String[]> disks(Context c) {
        List<String[]> out = new ArrayList<>();
        if (Build.VERSION.SDK_INT < 24) return out;
        try {
            StorageManager sm = (StorageManager) c.getSystemService(Context.STORAGE_SERVICE);
            if (sm == null) return out;
            for (StorageVolume v : sm.getStorageVolumes()) {
                if (!v.isRemovable() || v.isPrimary()) continue;
                if (!"mounted".equals(v.getState()) && !"mounted_ro".equals(v.getState())) continue;
                String id = v.getUuid();
                String dir = null;
                if (Build.VERSION.SDK_INT >= 30) {
                    File f = v.getDirectory();
                    if (f != null) dir = f.getPath();
                }
                if (dir == null && id != null) dir = "/storage/" + id;
                if (dir == null) continue;
                out.add(new String[] {id != null ? id : dir, dir});
            }
        } catch (Throwable t) {
            Log.w(TAG, "Could not list the disks: " + t.getMessage());
        }
        return out;
    }

    private static void read(Context c, String dir) {
        String d = quoted(dir);
        String[] network;
        try (LoopbackAdb adb = LoopbackAdb.connect(c, 0)) {
            String out = adb.shell("f=$(ls " + d + " 2>/dev/null | grep -ixE 'wifi\\.txt|רשת\\.txt' | head -1); "
                + "if [ -n \"$f\" ]; then echo \"FILE=$f\"; head -c 2048 " + d + "/\"$f\" | base64; fi", 20_000);
            int at = out.indexOf("FILE=");
            if (at < 0) return; // A disk-on-key without a network file: nothing to do, nothing to say.
            int eol = out.indexOf('\n', at);
            String body = eol < 0 ? "" : out.substring(eol + 1).trim();
            byte[] raw;
            try {
                raw = Base64.decode(body, Base64.DEFAULT);
            } catch (IllegalArgumentException e) {
                raw = null;
            }
            network = parse(raw);
            if (network == null) {
                say(c, "קובץ הרשת בדיסק און קי ריק או לא קריא. בשורה הראשונה צריך להיות שם הרשת, ובשנייה הסיסמה");
                BoxJournal.note(c, "warn", "box-usb-wifi", "הוכנס דיסק און קי עם קובץ רשת, אבל הקובץ ריק או לא קריא");
                return;
            }
            connect(c, adb, network[0], network[1]);
        } catch (LoopbackAdb.NotAllowed e) {
            say(c, "נמצא קובץ רשת בדיסק און קי, אבל לקופסה הזאת עוד אין הרשאה לחבר רשת לבד. צריך להגדיר אותה פעם אחת מהמחשב");
            BoxJournal.note(c, "warn", "box-usb-wifi", "הוכנס דיסק און קי, ולא הייתה גישה לשורת הפקודה של הקופסה כדי לקרוא אותו (המפתח של הלוח לא אושר בקופסה)");
        } catch (Throwable t) {
            Log.w(TAG, "Could not read the disk-on-key: " + t.getMessage());
        }
    }

    private static void connect(Context c, LoopbackAdb adb, String name, String password) throws Exception {
        JSONObject details = JournalStore.jsonOf("ssid", name);
        if (Build.VERSION.SDK_INT < 30) {
            say(c, "בגרסת האנדרואיד של הקופסה הזאת אי אפשר לחבר רשת מקובץ. צריך לחבר אותה בהגדרות");
            BoxJournal.note(c, "warn", "box-usb-wifi", "הוכנס דיסק און קי עם הרשת \"" + name + "\", ובגרסת האנדרואיד של הקופסה אין דרך לחבר רשת מקובץ", details, 0);
            return;
        }
        String q = quoted(name);
        String before = adb.shell("cmd wifi status 2>/dev/null | grep -m1 'connected to'", 10_000);
        if (before.contains("connected to \"" + name + "\"") && OfflineStore.online(c)) {
            say(c, "הקופסה כבר מחוברת לרשת \"" + name + "\". אפשר להוציא את הדיסק און קי");
            return;
        }
        say(c, "נמצא קובץ רשת בדיסק און קי: מתחבר לרשת \"" + name + "\"…");
        String how = password.isEmpty() ? "open" : (password.length() >= 8 ? "wpa2 " + quoted(password) : null);
        if (how == null) {
            say(c, "הסיסמה בקובץ קצרה מדי (צריך לפחות 8 תווים). בדקו את הקובץ");
            BoxJournal.note(c, "warn", "box-usb-wifi", "הוכנס דיסק און קי עם הרשת \"" + name + "\", והסיסמה בקובץ קצרה מ-8 תווים", details, 0);
            return;
        }
        String out = adb.shell("svc wifi enable; sleep 2; cmd wifi connect-network " + q + " " + how + " 2>&1 | head -3", 30_000);
        // The answer of the command itself (it does not repeat the password) goes into the details.
        try {
            details.put("answer", out.trim());
        } catch (Exception ignored) { /* the message is enough */ }
        boolean connected = false;
        String status = "";
        for (int i = 0; i < 10 && !connected; i++) {
            Thread.sleep(3_000L);
            status = adb.shell("cmd wifi status 2>/dev/null | grep -m1 'connected to'", 10_000);
            connected = status.contains("connected to \"" + name + "\"");
        }
        if (connected) {
            say(c, "הקופסה התחברה לרשת \"" + name + "\". אפשר להוציא את הדיסק און קי");
            BoxJournal.note(c, "info", "box-usb-wifi", "הקופסה חוברה לרשת \"" + name + "\" מקובץ בדיסק און קי", details, 0);
        } else {
            say(c, "לא הצלחתי להתחבר לרשת \"" + name + "\". בדקו את שם הרשת והסיסמה בקובץ, והכניסו את הדיסק און קי שוב");
            BoxJournal.note(c, "warn", "box-usb-wifi", "ניסיון לחבר את הקופסה לרשת \"" + name + "\" מקובץ בדיסק און קי לא הצליח", details, 0);
        }
    }

    /** A message on the TV, long enough to read from across the room (shown twice in a row). */
    private static void say(Context c, String text) {
        Handler main = new Handler(Looper.getMainLooper());
        main.post(() -> {
            try {
                Toast.makeText(c, text, Toast.LENGTH_LONG).show();
                main.postDelayed(() -> Toast.makeText(c, text, Toast.LENGTH_LONG).show(), 3_500L);
            } catch (Throwable t) {
                Log.w(TAG, "Could not show: " + t.getMessage());
            }
        });
    }
}
