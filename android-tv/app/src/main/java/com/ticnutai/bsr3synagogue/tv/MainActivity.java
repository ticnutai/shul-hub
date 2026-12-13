package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.RenderProcessGoneDetail;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebViewClient;

import org.json.JSONObject;

/**
 * Host activity for the synagogue wall display.
 *
 * Unlike the congregant app this screen is an appliance: nobody is present to
 * wake it, dismiss a system bar, or restart it. The two window flags below are
 * what make it behave like signage rather than like an app that happens to be
 * open.
 */
public class MainActivity extends BridgeActivity {

    private long createdAt;

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Who started the process, for the box's journal (BoardApp).
        BoardApp.markVia("activity");
        // The board updates itself from the website (ApkUpdater, src/tv/apkUpdate.ts).
        registerPlugin(ApkUpdater.class);
        super.onCreate(savedInstanceState);

        // A fresh screen every night (see NightlyRestart).
        createdAt = SystemClock.elapsedRealtime();
        NightlyRestart.boardCreatedAt = createdAt;
        NightlyRestart.schedule(this);
        // And the check that opens the board again if it ever stops being on
        // the screen (Keepalive).
        Keepalive.schedule(this);
        // And updates itself at night, where Android allows it (AutoUpdate).
        AutoUpdate.start(this);
        // And comes back to the front when something else takes the screen (BoardGuard).
        BoardGuard.start(this);

        // The board is useless once the panel sleeps, and a TV with no input
        // events sleeps on its own schedule. The web layer also requests a
        // screen wake lock; this covers the case where that API is missing on
        // an older Android TV WebView.
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Behind the board, always: Jerusalem's sky through a window of stone - never black, never white, never
        // another screen (the gabbai, 10.12.2026: "at worst a picture of the sky, something holy"). It is what
        // shows while the page is not drawn yet, while it is being rebuilt, and while it rests after crashes.
        try {
            getWindow().setBackgroundDrawableResource(R.drawable.calm_sky);
        } catch (Throwable ignored) { /* the default background */ }

        // Hide the system bars. They serve no purpose without a remote in use
        // and, being static and bright, are the most likely thing on screen to
        // burn into a panel left on for months.
        // Android draws its own focus highlight over a focused view once the
        // device is in key-navigation mode, which a TV always is after the first
        // remote press. On the board it showed as a frame around the whole
        // screen. The page has nothing focusable, so the highlight is pure noise.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && getBridge() != null) {
            getBridge().getWebView().setDefaultFocusHighlightEnabled(false);
        }

        // Text at the size the board lays it out. Android's font-size setting
        // otherwise enlarges the text and not the boxes around it, and the
        // board's lists spill out of their panels (seen at אהל אברהם). The
        // board has its own text size, set by the gabbai in the editor.
        if (getBridge() != null) {
            getBridge().getWebView().getSettings().setTextZoom(100);
            // The updater, reachable from the board on the website too (NativeBridge).
            WebView web = getBridge().getWebView();
            web.addJavascriptInterface(new NativeBridge(this, web), NativeBridge.NAME);
            // Until the page paints, the sky behind it shows through - not a white page.
            web.setBackgroundColor(android.graphics.Color.TRANSPARENT);
            watchUnresponsive(web);
            // The board's pictures from the box itself when there is no internet (OfflineStore).
            getBridge().setWebViewClient(new BridgeWebViewClient(getBridge()) {
                @Override
                public WebResourceResponse shouldInterceptRequest(WebView view, WebResourceRequest request) {
                    WebResourceResponse kept = OfflineStore.serve(MainActivity.this, request);
                    return kept != null ? kept : super.shouldInterceptRequest(view, request);
                }

                /*
                 * The move to the website's copy can fail after it was asked for: the website answered the
                 * APK's copy a second ago, and the page itself then does not load. On the wall at אפי קפיטל
                 * (9.12.2026), after a restart: the box's private network came up just then and cut the
                 * connection, and the screen stood on the browser's own "page not available" - with nothing
                 * on it that could ever try again. A page that fails to load is never left on the wall: the
                 * board goes back to the copy it carries, which tries the website again after a while.
                 */
                @Override
                public void onReceivedError(WebView view, WebResourceRequest request, android.webkit.WebResourceError error) {
                    super.onReceivedError(view, request, error);
                    backToOwnCopy(view, request, error == null ? 0 : error.getErrorCode(), false);
                }

                @Override
                public void onReceivedHttpError(WebView view, WebResourceRequest request, WebResourceResponse errorResponse) {
                    super.onReceivedHttpError(view, request, errorResponse);
                    if (errorResponse != null && errorResponse.getStatusCode() >= 400) backToOwnCopy(view, request, errorResponse.getStatusCode(), true);
                }

                /*
                 * The page itself can load and its scripts not: the website's board page is an empty root and one
                 * script, and a connection cut while that script (or a file it imports) is downloading - a new
                 * version, not in the cache yet - leaves the wall dark-blue, with none of the board's code there
                 * to ever try again. A minute after the website's page finished loading, the board is asked
                 * whether anything was drawn; an empty page counts as a page that did not load.
                 */
                @Override
                public void onPageFinished(WebView view, String url) {
                    super.onPageFinished(view, url);
                    try {
                        armStartCheck(view, url);
                    } catch (Throwable t) {
                        android.util.Log.w("ShulHubTvBoard", "Could not arm the board's start check: " + t.getMessage());
                    }
                }

                // A new page started loading (a reload, a move to a new version): the check armed for the
                // previous page is not asked of this half-loaded one; its own onPageFinished arms a fresh one.
                @Override
                public void onPageStarted(WebView view, String url, android.graphics.Bitmap favicon) {
                    super.onPageStarted(view, url, favicon);
                    try {
                        startCheckSeq += 1;
                        startCheck.removeCallbacksAndMessages(null);
                    } catch (Throwable t) {
                        android.util.Log.w("ShulHubTvBoard", "Could not cancel the board's start check: " + t.getMessage());
                    }
                }

                /*
                 * The page's renderer died (out of memory, or a crash of its own). Unhandled, Android takes the whole
                 * app down with it - the guard and the journal too (Capacitor answers "not handled" when no plugin
                 * claims it). Handled: written down, and the board opened afresh in a new screen with a new WebView.
                 */
                @Override
                public boolean onRenderProcessGone(WebView view, RenderProcessGoneDetail detail) {
                    try {
                        if (super.onRenderProcessGone(view, detail)) return true;
                    } catch (Throwable ignored) {
                        // Handled here instead.
                    }
                    try {
                        rendererGone(view, detail);
                    } catch (Throwable t) {
                        android.util.Log.w("ShulHubTvBoard", "Renderer recovery failed: " + t.getMessage());
                    }
                    return true;
                }
            });
        }

        View decor = getWindow().getDecorView();
        decor.setSystemUiVisibility(
            View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
        );

        // Created while the board's page is being let be (the system brought the home screen back, or the
        // screen was recreated): the page is not loaded until the rest is over.
        if (rendererBackingOff(this)) {
            try {
                WebView web = getBridge() != null ? getBridge().getWebView() : null;
                if (web != null) {
                    web.stopLoading();
                    web.loadUrl("about:blank");
                    web.setVisibility(View.INVISIBLE);
                }
            } catch (Throwable t) {
                android.util.Log.w("ShulHubTvBoard", "Could not hold the board back: " + t.getMessage());
            }
            restThenReload();
        }
    }

    private final Handler rest = new Handler(Looper.getMainLooper());

    /**
     * The rest after the page crashed again and again: this screen stays in front, empty and dark, and
     * opens the board afresh when the rest is over. Not finish(): on a box whose home screen is the board
     * (every real board, kiosk mode), finishing sends Android home - which is this screen again, created at
     * once, loading the same page; the crash loop went on in threes and the rest never happened.
     */
    private void restThenReload() {
        long wait = Math.max(1_000L, rendererBackoffUntilEl - SystemClock.elapsedRealtime());
        rest.removeCallbacksAndMessages(null);
        rest.postDelayed(() -> {
            try {
                if (!isFinishing() && !isDestroyed()) recreate();
            } catch (Throwable t) {
                android.util.Log.w("ShulHubTvBoard", "Could not open the board after the rest: " + t.getMessage());
            }
        }, wait);
    }

    private long wentBackAt = 0;
    private static long ownCopySaidAt = 0;
    private static int ownCopyUnsaid = 0;

    /** A page of the website that did not load: the board's own copy instead, told that the move just failed. */
    private void backToOwnCopy(WebView view, WebResourceRequest request, int code, boolean http) {
        try {
            if (request == null || !request.isForMainFrame()) return;
            String host = request.getUrl() == null ? null : request.getUrl().getHost();
            JSONObject d = new JSONObject().put("code", code).put("host", host).put("http", http);
            ownCopyInstead(view, host, http ? "השרת החזיר שגיאה" : "אין חיבור לשרת", d);
        } catch (Exception e) {
            android.util.Log.w("ShulHubTvBoard", "Could not go back to the board's own copy: " + e.getMessage());
        }
    }

    private final Handler startCheck = new Handler(Looper.getMainLooper());
    /** Which page load the pending start check belongs to; a newer load (or a dead page) makes it stale. */
    private int startCheckSeq = 0;

    /** A minute after a page of the website finished loading: was the board drawn at all? (onPageFinished) */
    private void armStartCheck(WebView view, String url) {
        int seq = ++startCheckSeq;
        startCheck.removeCallbacksAndMessages(null);
        String host = null;
        try {
            host = url == null ? null : android.net.Uri.parse(url).getHost();
        } catch (Throwable ignored) { /* not an address */ }
        // The copy in the APK (and about:blank during the rest) is not checked: there is nowhere further back.
        if (host == null || "localhost".equals(host)) return;
        final String checkedHost = host;
        startCheck.postDelayed(() -> {
            try {
                if (seq != startCheckSeq || isFinishing() || isDestroyed()) return;
                view.evaluateJavascript(
                    "(function(){var r=document.getElementById('root');return !!(r&&r.childElementCount);})()",
                    drawn -> {
                        try {
                            if (seq != startCheckSeq || isFinishing() || isDestroyed()) return;
                            if (!"false".equals(drawn)) return;
                            JSONObject d = new JSONObject().put("code", 0).put("host", checkedHost).put("http", false).put("empty", true);
                            ownCopyInstead(view, checkedHost, "הדף נשאר ריק, כנראה חלק מהקבצים שלו לא הגיעו", d);
                        } catch (Throwable t) {
                            android.util.Log.w("ShulHubTvBoard", "Could not act on the board's start check: " + t.getMessage());
                        }
                    });
            } catch (Throwable t) {
                android.util.Log.w("ShulHubTvBoard", "Could not check that the board started: " + t.getMessage());
            }
        }, 60_000L);
    }

    /** The website's board is not on the wall (why, in Hebrew): the board's own copy instead, told that the move just failed. */
    private void ownCopyInstead(WebView view, String host, String why, JSONObject d) {
        try {
            if (getBridge() == null) return;
            // The copy in the APK itself is all there is: nowhere further back to go.
            if (host == null || "localhost".equals(host)) return;
            long now = SystemClock.elapsedRealtime();
            if (wentBackAt != 0 && now - wentBackAt < 10_000) return;
            wentBackAt = now;
            // Said once in 10 minutes, with how many more since (the host only: the address's query may carry the screen's identity).
            if (ownCopySaidAt != 0 && now - ownCopySaidAt < 10 * 60_000L) {
                ownCopyUnsaid += 1;
            } else {
                int more = ownCopyUnsaid;
                ownCopySaidAt = now;
                ownCopyUnsaid = 0;
                BoxJournal.note(this, "warn", "box-page", "הלוח מהאתר לא נטען (" + why
                    + "); הקופסה חזרה לעותק של הלוח שבתוכה" + (more > 0 ? " (קרה עוד " + JournalStore.times(more) + " מאז הפעם הקודמת)" : ""), d, 0);
            }
            String own = getBridge().getLocalUrl() + "/?after-failed-move=" + System.currentTimeMillis();
            android.util.Log.w("ShulHubTvBoard", "The website's board did not load (" + host + "); back to the board's own copy");
            view.post(() -> view.loadUrl(own));
        } catch (Exception e) {
            android.util.Log.w("ShulHubTvBoard", "Could not go back to the board's own copy: " + e.getMessage());
        }
    }

    /* The way out for a person at the box, whatever the page does (10.12.2026, the Xiaomi box locked out of its
       own settings with no internet - the board's menu asked the server for its code): Back five times within
       four seconds asks for the box's code (CodeGate), and the right code opens the box's settings, the guard
       let be for a quarter of an hour. In the app itself, so it works with no internet, with a stuck page,
       with no menu at all. */
    // Static: a second Back may close the board and Android opens it again as the home screen - the count goes on.
    private static final long[] backPresses = new long[5];
    private static int backAt = 0;

    @Override
    public boolean dispatchKeyEvent(android.view.KeyEvent event) {
        try {
            if (event.getKeyCode() == android.view.KeyEvent.KEYCODE_BACK && event.getAction() == android.view.KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) {
                long now = SystemClock.elapsedRealtime();
                backPresses[backAt % 5] = now;
                backAt += 1;
                long oldest = backPresses[backAt % 5];
                if (backAt >= 5 && now - oldest <= 4_000L) {
                    backAt = 0;
                    java.util.Arrays.fill(backPresses, 0L);
                    // The box's code first (13.12.2026): whoever holds the remote does not reach the settings by
                    // pressing Back alone. Checked in the app, so it opens with no internet as well.
                    CodeGate.ask(this);
                    return true;
                }
            }
            // A remote with digits: the code typed anywhere opens the settings at once.
            int key = event.getKeyCode();
            if (key >= android.view.KeyEvent.KEYCODE_0 && key <= android.view.KeyEvent.KEYCODE_9
                    && event.getAction() == android.view.KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0
                    && CodeGate.typedDigit(key - android.view.KeyEvent.KEYCODE_0)) {
                CodeGate.openSettings(this, "קוד הקופסה הוקלד בספרות השלט");
                return true;
            }
        } catch (Throwable ignored) {
            // The key goes on as usual.
        }
        return super.dispatchKeyEvent(event);
    }

    /**
     * A page that hangs - its script stuck, the screen frozen on one moment - is not left on the wall: once the
     * page has not answered for 30 seconds its renderer is ended, and the board is rebuilt the way a crashed
     * page is (onRenderProcessGone). Android 10+; before it, the page's own watchdog and the guard are all.
     */
    private void watchUnresponsive(WebView web) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.Q) return;
        try {
            web.setWebViewRenderProcessClient(new android.webkit.WebViewRenderProcessClient() {
                private long since = 0;

                @Override
                public void onRenderProcessUnresponsive(WebView view, android.webkit.WebViewRenderProcess renderer) {
                    long now = SystemClock.elapsedRealtime();
                    if (since == 0) since = now;
                    if (now - since < 30_000L || renderer == null) return;
                    since = 0;
                    try {
                        BoxJournal.note(MainActivity.this, "warn", "box-renderer", "הדף של הלוח נתקע ולא הגיב חצי דקה, והאפליקציה סגרה אותו ופתחה אותו מחדש",
                            new org.json.JSONObject().put("hung", true), 0);
                    } catch (Throwable ignored) { /* only a note */ }
                    try {
                        renderer.terminate();
                    } catch (Throwable ignored) { /* already gone */ }
                }

                @Override
                public void onRenderProcessResponsive(WebView view, android.webkit.WebViewRenderProcess renderer) {
                    since = 0;
                }
            });
        } catch (Throwable t) {
            // Not on this WebView: the page's own watchdog stays.
        }
    }

    /** Until when the board is let be after its page crashed again and again (time since boot); read by the guard, the quarter-hour check and onCreate. */
    private static volatile long rendererBackoffUntilEl = 0;

    static boolean rendererBackingOff(Context context) {
        return SystemClock.elapsedRealtime() < rendererBackoffUntilEl;
    }

    /**
     * The renderer is gone: written down (synced), the dead WebView taken off the screen and destroyed, and
     * the board opened again in a new screen - the same path the nightly restart takes (or, where the guard
     * would leave the board behind something else, rebuilt in place behind it). At the third death
     * in half an hour the board is let be for 10 minutes: this screen stays in front, dark, and opens the
     * page again itself when the time is over (restThenReload; the guard and the quarter-hour check hold
     * back meanwhile).
     */
    private void rendererGone(WebView view, RenderProcessGoneDetail detail) throws Exception {
        long el = SystemClock.elapsedRealtime();
        boolean crashed = detail != null && detail.didCrash();
        int priority = detail != null ? detail.rendererPriorityAtExit() : -1;
        String host = "";
        try {
            String url = view.getUrl();
            host = url == null ? "" : String.valueOf(android.net.Uri.parse(url).getHost());
        } catch (Throwable ignored) { /* not known */ }
        SharedPreferences p = getSharedPreferences(JournalStore.PREFS, MODE_PRIVATE);
        String boot = JournalStore.bootKey(this);
        StringBuilder kept = new StringBuilder();
        int recent = 1;
        if (boot.equals(p.getString("renderer_boot", ""))) {
            for (String t : p.getString("renderer_deaths", "").split(",")) {
                try {
                    long at = Long.parseLong(t.trim());
                    if (el - at <= 30 * 60_000L) {
                        recent += 1;
                        kept.append(at).append(',');
                    }
                } catch (Exception ignored) { /* an empty or broken entry */ }
            }
        }
        kept.append(el);
        boolean backoff = recent >= 3;
        if (backoff) {
            rendererBackoffUntilEl = el + 10 * 60_000L;
            p.edit().putString("renderer_deaths", "").putString("renderer_boot", boot).putLong("renderer_backoff_el", rendererBackoffUntilEl).apply();
        } else {
            p.edit().putString("renderer_deaths", kept.toString()).putString("renderer_boot", boot).apply();
        }
        // The dead page is not asked whether it started (armStartCheck).
        startCheckSeq += 1;
        startCheck.removeCallbacksAndMessages(null);
        // Brought to the front only where the guard would bring it itself: not over the settings while the
        // guard is paused, not over another app on a box whose home screen is not the board - and not as a
        // start from the background that Android may refuse silently, leaving this screen with no page.
        // Elsewhere the board is rebuilt in place, behind whatever is in front.
        boolean front = BoardGuard.boardInFront() || (BoardGuard.isHomeScreen(this) && !BoardGuard.paused(this));
        // With the screen off nothing is in front of the board: it is only not shown, so the line says so
        // rather than "behind what is shown now".
        boolean screenOn = true;
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null) screenOn = pm.isInteractive();
        } catch (Throwable ignored) { /* not known: taken as on */ }
        JSONObject d = new JSONObject().put("didCrash", crashed).put("priority", priority).put("host", host).put("recent", recent).put("backoff", backoff).put("front", front).put("screenOn", screenOn);
        String when = JournalStore.hhmm(System.currentTimeMillis());
        BoxJournal.note(this, "error", "box-renderer", backoff
            ? "הדף של הלוח קרס " + JournalStore.times(recent) + " בחצי שעה; הוא ייפתח שוב בעוד 10 דקות"
            : "הדף של הלוח קרס ב-" + when + " (" + (crashed ? "הוא קרס מעצמו" : "המערכת סגרה אותו כי נגמר הזיכרון בקופסה") + "). "
                + (front ? "האפליקציה פתחה את הלוח מחדש על המסך"
                    : screenOn ? "האפליקציה בנתה את הלוח מחדש מאחורי מה שמוצג עכשיו"
                    : "האפליקציה בנתה את הלוח מחדש בזמן שהמסך כבוי"),
            d, JournalStore.PIN | JournalStore.SYNC);
        try {
            if (view.getParent() instanceof ViewGroup) ((ViewGroup) view.getParent()).removeView(view);
        } catch (Throwable ignored) { /* already off the screen */ }
        try {
            view.destroy();
        } catch (Throwable ignored) { /* already destroyed */ }
        if (backoff) {
            // Stays in front, dark, and opens the board itself when the 10 minutes are over (restThenReload).
            try {
                // The sky, not a dark screen, while it rests.
                android.widget.ImageView calm = new android.widget.ImageView(this);
                calm.setScaleType(android.widget.ImageView.ScaleType.CENTER_CROP);
                calm.setImageResource(R.drawable.calm_sky);
                setContentView(calm);
            } catch (Throwable ignored) { /* the dead page is off the screen already */ }
            restThenReload();
            return;
        }
        if (!front) {
            recreate();
            return;
        }
        Intent launch = new Intent(this, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK);
        startActivity(launch);
    }

    /**
     * Back, handed to the board rather than swallowed.
     *
     * The board is served from the website, not from the copy inside this
     * APK, and on that origin Capacitor's plugin bridge does not apply: every
     * call answers '"App" plugin is not implemented on android' - measured on
     * a box on 28.9. So the app's own Back listener was never registered, and
     * pressing Back on the remote did nothing at all. A menu that says "press
     * Back to close" and does not close is a trap on a wall nobody can reach.
     *
     * This needs no plugin. The key press is offered to the page as an
     * ordinary event, and the page says whether it used it: a menu that is
     * open closes, and if nothing wanted it the app behaves as it did before.
     * Asking the page is asynchronous, so the press cannot be answered on the
     * spot - the answer comes back and, if the page did not want it, Back is
     * carried out then.
     */
    @Override
    public void onBackPressed() {
        WebView web = getBridge() != null ? getBridge().getWebView() : null;
        if (web == null) {
            super.onBackPressed();
            return;
        }
        web.evaluateJavascript(
            "(function(){try{var e=new KeyboardEvent('keydown',{key:'GoBack',bubbles:true,cancelable:true});"
                + "window.dispatchEvent(e);return e.defaultPrevented?'1':'0';}catch(err){return '0';}})()",
            value -> {
                // `super` cannot be reached from inside a lambda, so the
                // ordinary behaviour is kept in a method of its own.
                if (!"\"1\"".equals(value) && !"1".equals(value)) defaultBack();
            });
    }

    /** What Back did before the page was given the chance to want it. */
    private void defaultBack() {
        super.onBackPressed();
    }

    /**
     * In front, or not: what the guard looks at (BoardGuard).
     *
     * Resumed, not merely started: the box's settings open as a panel over a
     * third of the screen, see-through, and the board behind it is still
     * "started" - on the wall at אפי קפיטל (9.12.2026) the guard, looking at
     * that, left the panel over the board for as long as nobody closed it.
     * Whatever takes the remote away from the board is in front of it.
     */
    @Override
    public void onResume() {
        super.onResume();
        BoardGuard.boardStarted();
    }

    @Override
    public void onPause() {
        BoardGuard.boardStopped();
        super.onPause();
    }

    @Override
    public void onDestroy() {
        rest.removeCallbacksAndMessages(null);
        startCheck.removeCallbacksAndMessages(null);
        // During the nightly restart the new screen is created before the old
        // one is destroyed; only clear the mark if it is still ours.
        if (NightlyRestart.boardCreatedAt == createdAt) NightlyRestart.boardCreatedAt = 0;
        super.onDestroy();
    }
}
