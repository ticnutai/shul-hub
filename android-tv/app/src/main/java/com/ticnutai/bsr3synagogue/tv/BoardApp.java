package com.ticnutai.bsr3synagogue.tv;

import android.app.Application;
import android.content.Context;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * The app's process, as such: what the box's journal needs before any screen or service exists.
 *
 *   - When the process started (`procStartEl`), and which of the app's doors started it (`via`): the boot
 *     receiver, the quarter-hour check, the nightly restart, the board itself, or Android bringing the
 *     guard back on its own. "The app came up" says little; "the quarter-hour check found the app gone and
 *     started it" says what happened.
 *   - A crash, written down by the crashing thread itself, plainly and synced (last-crash.json): no journal,
 *     no lock, no network - none of that can be trusted while the process is going down. The next start
 *     puts it in the journal beside Android's own record of the exit (ExitReasons).
 *   - The journal's store started, and the preferences it reads loaded off the main thread, so that the
 *     receivers that read them later read memory, not the disk.
 */
public class BoardApp extends Application {

    private static final String TAG = "ShulHubTvApp";
    static final String CRASH_FILE = "last-crash.json";

    /** When this process started, in time since boot. */
    static volatile long procStartEl = SystemClock.elapsedRealtime();
    /** The same moment on the wall clock (as the clock stood then: it may not have been right yet). */
    static volatile long procStartWall = System.currentTimeMillis();
    private static volatile String via;
    private static volatile Context context;

    /** The application's context, for code that is told of something without one (NetWatch.serverReport); null before onCreate. */
    static Context context() {
        return context;
    }

    /** The first door through which the process was entered; later ones do not change it. */
    static void markVia(String door) {
        if (via == null) via = door;
    }

    /** Which door started the process; none means Android started the guard again by itself. */
    static String via() {
        return via == null ? "service-restart" : via;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        context = getApplicationContext();
        try {
            procStartEl = Build.VERSION.SDK_INT >= Build.VERSION_CODES.N
                ? android.os.Process.getStartElapsedRealtime() : SystemClock.elapsedRealtime();
            procStartWall = System.currentTimeMillis() - (SystemClock.elapsedRealtime() - procStartEl);
        } catch (Throwable ignored) {
            // The defaults above: the moment this class was loaded, a few hundred milliseconds later.
        }
        installCrashHandler(this);
        try {
            JournalStore.watchClock();
            JournalStore.init(this);
            // Loaded here, on the journal's thread: a receiver that reads them later reads memory.
            final Context c = getApplicationContext();
            JournalStore.io.execute(() -> {
                try {
                    if (!JournalStore.unlocked(c)) return;
                    c.getSharedPreferences(JournalStore.PREFS, MODE_PRIVATE).getAll();
                    c.getSharedPreferences("board_guard", MODE_PRIVATE).getAll();
                    c.getSharedPreferences("box_shell", MODE_PRIVATE).getAll();
                } catch (Throwable ignored) {
                    // Read on first use instead.
                }
            });
        } catch (Throwable t) {
            Log.w(TAG, "The journal did not start: " + t.getMessage());
        }
    }

    private static void installCrashHandler(Context context) {
        final Context c = context.getApplicationContext();
        final Thread.UncaughtExceptionHandler previous = Thread.getDefaultUncaughtExceptionHandler();
        Thread.setDefaultUncaughtExceptionHandler((thread, error) -> {
            try {
                writeCrash(c, thread, error);
            } catch (Throwable ignored) {
                // Nothing else may stand between the crash and Android's own handling of it.
            }
            if (previous != null) {
                previous.uncaughtException(thread, error);
            } else {
                android.os.Process.killProcess(android.os.Process.myPid());
                System.exit(10);
            }
        });
    }

    /** The crash, as it is, on the crashing thread: the next start reads it (ExitReasons). */
    private static void writeCrash(Context c, Thread thread, Throwable error) throws Exception {
        JSONObject o = new JSONObject()
            .put("at", System.currentTimeMillis())
            .put("el", SystemClock.elapsedRealtime())
            .put("thread", thread == null ? "" : thread.getName())
            .put("cls", error.getClass().getName())
            .put("msg", cut(String.valueOf(error.getMessage()), 300));
        JSONArray frames = new JSONArray();
        StackTraceElement[] stack = error.getStackTrace();
        for (int i = 0; i < stack.length && i < 20; i++) frames.put(stack[i].toString());
        o.put("frames", frames);
        Throwable cause = error.getCause();
        if (cause != null) {
            o.put("cause", cause.getClass().getName() + ": " + cut(String.valueOf(cause.getMessage()), 200));
            StackTraceElement[] cs = cause.getStackTrace();
            if (cs.length > 0) o.put("causeAt", cs[0].toString());
        }
        File f = new File(c.getFilesDir(), CRASH_FILE);
        try (FileOutputStream out = new FileOutputStream(f)) {
            out.write(o.toString().getBytes(StandardCharsets.UTF_8));
            out.getFD().sync();
        }
    }

    private static String cut(String s, int max) {
        return s.length() > max ? s.substring(0, max) : s;
    }
}
