package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.net.ConnectivityManager;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.Uri;
import android.os.Build;
import android.os.SystemClock;
import android.util.Log;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * What the board needs to stand with no internet, kept on the box itself.
 *
 * The board lives on the website (remoteBoard.ts) and the APK carries a copy
 * for when the website is out of reach. That copy came up after a power cut
 * with no internet as a different board: the day's prayers, the shiurim and
 * the gabbai's whole design are saved by the page in the WEBSITE's storage,
 * which the APK's copy - another origin - cannot read; and the pictures of a
 * kit (its painted room) are files of the website the APK does not carry at
 * all. The gabbai (אפי קפיטל, 9.12.2026): "with no internet, all of it - the
 * times and everything, tomorrow's too - goes on".
 *
 * So the two copies share one store, here, through NativeBridge (a JavaScript
 * interface belongs to the WebView, not to a page's origin):
 *
 *   data      what the page last read from the server, by its own keys
 *             (useOfflineSnapshot.ts) - written by whichever copy is up, read
 *             by whichever comes up next.
 *   pictures  the pictures the board's design uses, fetched in the background
 *             while there is internet (cachePictures), and handed to the page
 *             in place of the network when there is none - or when the page is
 *             the APK's copy asking for a file of the website it never had.
 *
 * Nothing here can keep a board from coming up: every failure is a missing
 * answer, and the page then does what it did before there was a store.
 */
final class OfflineStore {

    private static final String TAG = "ShulHubTvOffline";
    private static final String SITE = "https://shul-hub.lovable.app";
    private static final String SITE_PICTURES = "/new-shul-assets/";
    private static final String STORAGE_PICTURES = "/storage/v1/object/public/community-media/";
    private static final long MAX_PICTURE_BYTES = 30L * 1024 * 1024;
    private static final int MAX_PICTURES = 400;
    private static final int MAX_DATA_CHARS = 8 * 1024 * 1024;
    /** A picture of the website may be painted anew under the same name: fetched again after a while. */
    private static final long SITE_PICTURE_FRESH_MS = 3L * 24 * 60 * 60 * 1000;

    private static final ExecutorService worker = Executors.newSingleThreadExecutor();
    private static volatile long onlineCheckedAt = 0;
    private static volatile boolean onlineLast = true;

    private OfflineStore() {}

    /* ------------------------------------------------------------- data -- */

    private static File dir(Context c, String name) {
        File d = new File(c.getFilesDir(), name);
        //noinspection ResultOfMethodCallIgnored
        d.mkdirs();
        return d;
    }

    private static String sha(String s) throws Exception {
        byte[] hash = MessageDigest.getInstance("SHA-1").digest(s.getBytes(StandardCharsets.UTF_8));
        StringBuilder out = new StringBuilder();
        for (byte b : hash) out.append(String.format("%02x", b));
        return out.toString();
    }

    /** Kept in the background: the page does not wait for the disk. Whole or not at all (a file of its own, then renamed). */
    static void put(Context context, String key, String value) {
        if (key == null || value == null || key.length() > 200 || value.length() > MAX_DATA_CHARS) return;
        Context c = context.getApplicationContext();
        worker.execute(() -> {
            try {
                File target = new File(dir(c, "offline-data"), sha(key));
                File part = new File(target.getPath() + ".part");
                try (OutputStream out = new FileOutputStream(part)) {
                    out.write(value.getBytes(StandardCharsets.UTF_8));
                }
                if (!part.renameTo(target)) {
                    //noinspection ResultOfMethodCallIgnored
                    target.delete();
                    //noinspection ResultOfMethodCallIgnored
                    part.renameTo(target);
                }
            } catch (Exception e) {
                Log.w(TAG, "Could not keep " + key + ": " + e.getMessage());
            }
        });
    }

    /** What was kept under the key, or "" for nothing. */
    static String get(Context context, String key) {
        try {
            if (key == null || key.length() > 200) return "";
            File f = new File(dir(context.getApplicationContext(), "offline-data"), sha(key));
            if (!f.exists() || f.length() > MAX_DATA_CHARS * 4L) return "";
            byte[] bytes = new byte[(int) f.length()];
            try (InputStream in = new FileInputStream(f)) {
                int at = 0;
                while (at < bytes.length) {
                    int n = in.read(bytes, at, bytes.length - at);
                    if (n < 0) break;
                    at += n;
                }
            }
            return new String(bytes, StandardCharsets.UTF_8);
        } catch (Exception e) {
            return "";
        }
    }

    /* --------------------------------------------------------- pictures -- */

    /**
     * The address a picture is kept under: the website's own address of it,
     * whichever copy of the board asks. Null for anything that is not a
     * picture of the board (the website's painted rooms, the synagogue's own
     * uploads).
     */
    static String pictureKey(Uri uri) {
        if (uri == null || uri.getHost() == null || uri.getPath() == null) return null;
        String host = uri.getHost(), path = uri.getPath();
        if (path.contains("..")) return null;
        boolean local = "localhost".equals(host);
        if (path.startsWith(SITE_PICTURES) && (local || SITE.equals("https://" + host))) return SITE + path;
        if (!local && "https".equals(uri.getScheme()) && path.startsWith(STORAGE_PICTURES)
            && (host.endsWith(".lovable.cloud") || host.endsWith(".supabase.co"))) {
            return "https://" + host + path;
        }
        return null;
    }

    private static File pictureFile(Context c, String key) throws Exception {
        return new File(dir(c, "offline-pictures"), sha(key));
    }

    private static String typeOf(String key) {
        String k = key.toLowerCase();
        if (k.endsWith(".webp")) return "image/webp";
        if (k.endsWith(".png")) return "image/png";
        if (k.endsWith(".svg")) return "image/svg+xml";
        if (k.endsWith(".gif")) return "image/gif";
        if (k.endsWith(".mp4")) return "video/mp4";
        if (k.endsWith(".webm")) return "video/webm";
        return "image/jpeg";
    }

    /**
     * The board's pictures (a JSON list of addresses, from the page), fetched
     * in the background into the box - those not here yet, and the website's
     * own again once in a while. Pictures no longer on the list go, once
     * there are too many.
     */
    static void cachePictures(Context context, String json) {
        Context c = context.getApplicationContext();
        worker.execute(() -> {
            try {
                JSONArray list = new JSONArray(json);
                Set<String> wanted = new HashSet<>();
                int fetched = 0;
                for (int i = 0; i < list.length() && wanted.size() < MAX_PICTURES; i++) {
                    String raw = list.optString(i, "");
                    String key = pictureKey(Uri.parse(raw.startsWith("/") ? SITE + raw : raw));
                    if (key == null || !wanted.add(sha(key))) continue;
                    File f = pictureFile(c, key);
                    boolean stale = key.startsWith(SITE) && System.currentTimeMillis() - f.lastModified() > SITE_PICTURE_FRESH_MS;
                    if (f.exists() && f.length() > 0 && !stale) continue;
                    if (!online(c)) continue;
                    if (download(key, f)) fetched += 1;
                }
                File[] all = dir(c, "offline-pictures").listFiles();
                if (all != null && all.length > MAX_PICTURES) {
                    for (File f : all) if (!wanted.contains(f.getName())) {
                        //noinspection ResultOfMethodCallIgnored
                        f.delete();
                    }
                }
                if (fetched > 0) Log.i(TAG, fetched + " pictures kept for a day with no internet (" + wanted.size() + " on the board)");
            } catch (Exception e) {
                Log.w(TAG, "Could not keep the board's pictures: " + e.getMessage());
            }
        });
    }

    private static boolean download(String address, File target) {
        File part = new File(target.getPath() + ".part");
        HttpURLConnection http = null;
        try {
            http = (HttpURLConnection) new URL(address).openConnection();
            http.setConnectTimeout(15_000);
            http.setReadTimeout(30_000);
            http.setInstanceFollowRedirects(true);
            if (http.getResponseCode() != 200) return false;
            String type = http.getContentType();
            // An error page in a picture's name would be shown as a broken picture for ever.
            if (type != null && type.startsWith("text/")) return false;
            long total = 0;
            try (InputStream in = http.getInputStream(); OutputStream out = new FileOutputStream(part)) {
                byte[] buffer = new byte[64 * 1024];
                int n;
                while ((n = in.read(buffer)) > 0) {
                    total += n;
                    if (total > MAX_PICTURE_BYTES) throw new Exception("too large");
                    out.write(buffer, 0, n);
                }
            }
            if (total == 0) return false;
            //noinspection ResultOfMethodCallIgnored
            target.delete();
            return part.renameTo(target);
        } catch (Exception e) {
            return false;
        } finally {
            //noinspection ResultOfMethodCallIgnored
            part.delete();
            if (http != null) http.disconnect();
        }
    }

    /**
     * A picture from the box, in place of the network - or null, and the
     * WebView then asks the network as it always did. Handed over when there
     * is no internet, and to the APK's copy for a file of the website (which
     * it never has); with internet the website's copy reads the network, so a
     * picture painted anew is seen at once.
     */
    static WebResourceResponse serve(Context context, WebResourceRequest request) {
        try {
            if (request == null || !"GET".equalsIgnoreCase(request.getMethod())) return null;
            Uri uri = request.getUrl();
            String key = pictureKey(uri);
            if (key == null) return null;
            Context c = context.getApplicationContext();
            boolean ofApkCopy = "localhost".equals(uri.getHost());
            if (!ofApkCopy && online(c)) return null;
            File f = pictureFile(c, key);
            if (!f.exists() || f.length() == 0) return null;
            Map<String, String> headers = new HashMap<>();
            headers.put("Access-Control-Allow-Origin", "*");
            headers.put("Cache-Control", "no-store");
            return new WebResourceResponse(typeOf(key), null, 200, "OK", headers, new FileInputStream(f));
        } catch (Exception e) {
            return null;
        }
    }

    /* ----------------------------------------------------------- online -- */

    /** Whether the box has internet that answers (not only a cable in a router that is itself cut off). Asked at most every few seconds. */
    static boolean online(Context context) {
        long now = SystemClock.elapsedRealtime();
        if (onlineCheckedAt != 0 && now - onlineCheckedAt < 5_000) return onlineLast;
        boolean result = true;
        try {
            ConnectivityManager cm = (ConnectivityManager) context.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                Network network = cm.getActiveNetwork();
                NetworkCapabilities caps = network == null ? null : cm.getNetworkCapabilities(network);
                result = caps != null
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_INTERNET)
                    && caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
            }
        } catch (Exception e) {
            // Not knowable: as before there was a store - the network is asked.
            result = true;
        }
        onlineLast = result;
        onlineCheckedAt = now;
        return result;
    }
}
