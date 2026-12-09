package com.ticnutai.bsr3synagogue.tv;

import android.app.Activity;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import org.json.JSONObject;

/**
 * The app, reachable from the board when the board comes from the website.
 *
 * Every box shows the board from https://shul-hub.lovable.app (remoteBoard.ts)
 * and on that origin Capacitor's plugins are not there: the self-updater was
 * written as one, so no box on a wall could ever update itself. A JavaScript
 * interface belongs to the WebView rather than to the page's origin, so it is
 * there whichever page is loaded - `window.ShulTvNative` in the board.
 *
 * It exposes the updater and nothing else, and downloads only from the
 * board's own website (UpdateFiles.allowed). Results of the download, which
 * takes a while, come back to the page as a `shul-apk` event.
 */
final class NativeBridge {

    static final String NAME = "ShulTvNative";

    private final Activity activity;
    private final WebView web;

    NativeBridge(Activity activity, WebView web) {
        this.activity = activity;
        this.web = web;
    }

    /**
     * {versionCode, versionName, canInstall, downloaded, silent, ...} as JSON,
     * or "" on failure. `silent`: this app updates itself at night (AutoUpdate),
     * so the page's own "press OK" flow stands aside.
     */
    @JavascriptInterface
    public String info() {
        try {
            JSONObject info = UpdateFiles.info(activity);
            AutoUpdate.describe(activity, info);
            return info.toString();
        } catch (Exception e) {
            return "";
        }
    }

    /** "עדכון עכשיו" from the admin: check, fetch and install now, silently where Android allows. */
    @JavascriptInterface
    public boolean installNow() {
        if (!AutoUpdate.silentCapable()) return false;
        AutoUpdate.installNow(activity);
        return true;
    }

    /** Starts the download; progress and the result arrive as `shul-apk` events. */
    @JavascriptInterface
    public boolean download(String url) {
        if (!UpdateFiles.allowed(url)) return false;
        new Thread(() -> {
            try {
                long bytes = UpdateFiles.download(activity, url, percent -> emit("progress", "percent", percent));
                emit("done", "bytes", bytes);
            } catch (Exception e) {
                emit("error", "message", String.valueOf(e.getMessage()));
            }
        }).start();
        return true;
    }

    /** "permission" when the one-time permission screen opened, "installing", or "error". */
    @JavascriptInterface
    public String install() {
        try {
            return UpdateFiles.install(activity) ? "permission" : "installing";
        } catch (Exception e) {
            return "error";
        }
    }

    /** Who this box is to the server ({url, key, id, secret}), for the commands meant for the box itself (BoxShell). */
    @JavascriptInterface
    public boolean linkBox(String json) {
        BoxShell.link(activity, json);
        return true;
    }

    /** What the page read from the server, kept on the box for a day with no internet (OfflineStore). */
    @JavascriptInterface
    public boolean putData(String key, String value) {
        OfflineStore.put(activity, key, value);
        return true;
    }

    /** What was kept under the key - by this copy of the board or the other - or "". */
    @JavascriptInterface
    public String getData(String key) {
        return OfflineStore.get(activity, key);
    }

    /** The board's pictures (a JSON list of addresses): fetched into the box in the background. */
    @JavascriptInterface
    public boolean cachePictures(String json) {
        OfflineStore.cachePictures(activity, json);
        return true;
    }

    /** Whether the box has internet that answers. */
    @JavascriptInterface
    public boolean online() {
        return OfflineStore.online(activity);
    }

    /**
     * The box's own screens let be for so many minutes (BoardGuard): asked from the board's menu
     * before somebody goes to the Wi-Fi settings. 0 ends it.
     */
    @JavascriptInterface
    public boolean pauseGuard(int minutes) {
        BoardGuard.pause(activity, minutes);
        return true;
    }

    /** The box's settings (the Wi-Fi), with the guard paused for a quarter of an hour so they can be used. */
    @JavascriptInterface
    public boolean openSettings() {
        try {
            BoardGuard.pause(activity, 15);
            android.content.Intent settings = new android.content.Intent(android.provider.Settings.ACTION_SETTINGS);
            settings.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
            activity.startActivity(settings);
            return true;
        } catch (Exception e) {
            BoardGuard.pause(activity, 0);
            return false;
        }
    }

    private void emit(String type, String key, Object value) {
        try {
            JSONObject detail = new JSONObject();
            detail.put("type", type);
            detail.put(key, value);
            String js = "window.dispatchEvent(new CustomEvent('shul-apk',{detail:" + detail + "}))";
            activity.runOnUiThread(() -> web.evaluateJavascript(js, null));
        } catch (Exception ignored) {
            // A page that is gone cannot be told; the next check starts again.
        }
    }
}
