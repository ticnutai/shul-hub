package com.ticnutai.boardremote;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.os.Handler;
import android.os.Looper;

import java.io.File;
import java.io.IOException;
import java.net.ConnectException;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

import dadb.AdbKeyPair;
import dadb.AdbShellResponse;
import dadb.AdbStream;
import dadb.Dadb;

/**
 * The line to one board box: the box's own command line, the way `adb` reaches it from the office computer
 * (scripts/tv-control.mjs), over the private network or the same Wi-Fi. A key on the phone is one command on
 * the box (`input keyevent ...`), at once, with no server in between.
 *
 * The phone has a key of its own (made once, kept in the app's files). The first time it reaches a box, the
 * box asks on its screen whether to allow it - once, with "always" ticked.
 *
 * Keys and pictures of the screen go on two separate threads, so a slow picture never holds a key back.
 */
final class BoxLink {

    interface Listener {
        /** The line's state, in the user's words; `ok` when the box answers. Called on the main thread. */
        void onState(String text, boolean ok);
    }

    private static final int CONNECT_MS = 6_000;
    private static final int READ_MS = 30_000;

    private final File dir;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService keys = Executors.newSingleThreadExecutor();
    private final ExecutorService pictures = Executors.newSingleThreadExecutor();

    private volatile Dadb dadb;
    private volatile String host = "";
    private volatile int port = 5555;
    /** Which box the line is to: a line opened for the previous box is not kept once another is chosen. */
    private volatile int generation = 0;
    private volatile int screenWidth = 1920, screenHeight = 1080;

    BoxLink(File dir, Listener listener) {
        this.dir = dir;
        this.listener = listener;
    }

    /** The box to talk to, as "host:port" (the port 5555 when none is given). */
    void target(String address) {
        String a = address.trim();
        int colon = a.lastIndexOf(':');
        String h = colon > 0 ? a.substring(0, colon) : a;
        int p = 5555;
        if (colon > 0) {
            try {
                p = Integer.parseInt(a.substring(colon + 1).trim());
            } catch (NumberFormatException ignored) {
                // the default port
            }
        }
        generation++;
        closeQuietly();
        host = h;
        port = p;
        keys.execute(() -> {
            try {
                open();
            } catch (Throwable e) {
                failed(e);
            }
        });
    }

    int screenWidth() {
        return screenWidth;
    }

    int screenHeight() {
        return screenHeight;
    }

    /** A command on the box, in order after the ones before it. */
    void run(String command) {
        keys.execute(() -> {
            try {
                open().shell(command);
            } catch (Throwable e) {
                failed(e);
            }
        });
    }

    /** A command on the box whose answer is wanted (on the main thread; null when it failed). */
    void ask(String command, java.util.function.Consumer<String> answer) {
        keys.execute(() -> {
            String out = null;
            try {
                AdbShellResponse r = open().shell(command);
                out = r.getAllOutput();
            } catch (Throwable e) {
                failed(e);
            }
            final String result = out;
            main.post(() -> answer.accept(result));
        });
    }

    /** One picture of the box's screen, made small for the phone (null when it could not be had). */
    void picture(java.util.function.Consumer<Bitmap> done) {
        pictures.execute(() -> {
            Bitmap b = null;
            try {
                b = takePicture();
            } catch (Throwable e) {
                // A picture that failed says nothing: the keys' line tells the state.
            }
            final Bitmap result = b;
            main.post(() -> done.accept(result));
        });
    }

    private Bitmap takePicture() throws IOException {
        Dadb d = open();
        AdbStream stream = d.open("exec:screencap -p");
        try {
            byte[] png = stream.getSource().readByteArray();
            BitmapFactory.Options o = new BitmapFactory.Options();
            o.inSampleSize = 3;
            return BitmapFactory.decodeByteArray(png, 0, png.length, o);
        } finally {
            try {
                stream.close();
            } catch (Exception ignored) {
                // done with it either way
            }
        }
    }

    void close() {
        generation++;
        closeQuietly();
    }

    private synchronized Dadb open() throws IOException {
        Dadb d = dadb;
        if (d != null) return d;
        if (host.isEmpty()) throw new IOException("no box");
        int mine = generation;
        say("מתחבר לקופסה… (בפעם הראשונה צריך לאשר על מסך הטלוויזיה)", false);
        d = Dadb.create(host, port, keys(), CONNECT_MS, READ_MS);
        AdbShellResponse size = d.shell("wm size");
        java.util.regex.Matcher m = java.util.regex.Pattern.compile("(\\d+)x(\\d+)\\s*$").matcher(size.getAllOutput().trim());
        if (m.find()) {
            screenWidth = Integer.parseInt(m.group(1));
            screenHeight = Integer.parseInt(m.group(2));
        }
        if (mine != generation) {
            closeOne(d);
            throw new IOException("another box was chosen");
        }
        dadb = d;
        say("מחובר לקופסה", true);
        return d;
    }

    private AdbKeyPair keys() throws IOException {
        File privateKey = new File(dir, "adbkey"), publicKey = new File(dir, "adbkey.pub");
        if (!privateKey.exists() || !publicKey.exists()) AdbKeyPair.generate(privateKey, publicKey);
        return AdbKeyPair.read(privateKey, publicKey);
    }

    private void failed(Throwable e) {
        closeQuietly();
        String why;
        if (e instanceof ConnectException) {
            why = "הקופסה לא מקבלת חיבור. בדוק שהיא דלוקה ושהכתובת נכונה.";
        } else if (e instanceof SocketTimeoutException) {
            why = "הקופסה לא ענתה בזמן. אם על מסך הטלוויזיה מופיעה שאלה אם לאשר, צריך לאשר (ולסמן \"תמיד\").";
        } else if (e instanceof UnknownHostException) {
            why = "הכתובת של הקופסה לא נמצאה.";
        } else if (e instanceof IOException && "another box was chosen".equals(e.getMessage())) {
            return;
        } else {
            why = "אין חיבור לקופסה. בדוק שהרשת הפרטית דלוקה בטלפון, או שהטלפון על אותה רשת עם הקופסה.";
        }
        say(why, false);
    }

    private void say(String text, boolean ok) {
        main.post(() -> listener.onState(text, ok));
    }

    private void closeQuietly() {
        Dadb d = dadb;
        dadb = null;
        if (d != null) closeOne(d);
    }

    private static void closeOne(Dadb d) {
        try {
            d.close();
        } catch (Exception ignored) {
            // closed either way
        }
    }
}
