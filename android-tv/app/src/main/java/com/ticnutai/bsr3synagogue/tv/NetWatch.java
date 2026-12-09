package com.ticnutai.bsr3synagogue.tv;

import android.content.Context;
import android.content.SharedPreferences;
import android.net.ConnectivityManager;
import android.net.LinkAddress;
import android.net.LinkProperties;
import android.net.Network;
import android.net.NetworkCapabilities;
import android.net.NetworkRequest;
import android.net.RouteInfo;
import android.os.Build;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

import org.json.JSONObject;

import java.net.ConnectException;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.SocketTimeoutException;
import java.net.UnknownHostException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Map;

/**
 * The box's network as it really is, for the journal.
 *
 * 1.52 listened only to "the default network": a line "the network is back" whenever Android picked one,
 * whether or not it reached anything, and nothing about the cable, the Wi-Fi or the private network on
 * their own - while under the private network (Tailscale) the default is the private network itself, which
 * Android marks as working without checking. So here each way is watched on its own:
 *
 *   - the cable and the Wi-Fi: up or down (5 seconds of quiet before it is said), whether the internet is
 *     reached through them (Android's own check; "no internet" said only after 20 seconds of it), and a
 *     change of address (a router that restarted hands out another);
 *   - the private network for remote management: up or down;
 *   - the default way the board's traffic takes, and whether Android blocks the app's network while the
 *     network itself works (what its low power standby does when the screen is off);
 *   - whether the board's server answers, from every request the app makes (journal, commands, box beat).
 *
 * Callbacks run on a thread of their own. At most 20 network lines an hour and 3 of a kind in 10 minutes;
 * the rest are counted and said with the next one.
 */
final class NetWatch {

    private static final String TAG = "ShulHubTvNetWatch";
    private static final long LINK_QUIET_MS = 5_000L, NO_INTERNET_MS = 20_000L;

    private static HandlerThread thread;
    private static Handler h;
    private static volatile boolean started = false;

    private static volatile String way = "";
    private static volatile boolean validated = false, blocked = false;
    private static Network defaultNet;
    private static String wayKeySaid = "";

    /** A way onto the network (the cable, the Wi-Fi, the private network), on the watcher's thread. */
    private static final class Link {
        final String code, kind, name;
        final Map<Network, String> verdicts = new HashMap<>();
        Boolean reportedUp;
        long downSinceEl = 0;
        String reportedVerdict = "";
        long badSinceEl = 0;
        String fp = "";
        final Runnable linkCheck = () -> checkLink(this);
        final Runnable verdictCheck = () -> checkVerdict(this);

        Link(String code, String kind, String name) {
            this.code = code;
            this.kind = kind;
            this.name = name;
        }

        int live() {
            return verdicts.size();
        }

        String verdict() {
            if (verdicts.isEmpty()) return "";
            if (verdicts.containsValue("ok")) return "ok";
            if (verdicts.containsValue("portal")) return "portal";
            return "unvalidated";
        }
    }

    private static final Link eth = new Link("E", "box-net-link", "כבל הרשת");
    private static final Link wifi = new Link("W", "box-net-link", "הרשת האלחוטית");
    private static final Link vpn = new Link("V", "box-net-vpn", "הרשת הפרטית לניהול מרחוק");

    private static final Map<String, List<Long>> said = new HashMap<>();
    private static final List<Long> saidHour = new ArrayList<>();
    private static int unsaid = 0;

    /* server health, any thread (synchronized) */
    private static int fails = 0;
    private static long firstFailEl = 0, serverDownSinceEl = 0;
    private static boolean serverDown = false;
    private static volatile Boolean serverOk = null;
    private static int disagreeMinutes = 0;
    private static boolean disagreeSaid = false;

    private NetWatch() {}

    static String wayCode() {
        return way.isEmpty() ? "?" : way;
    }

    static boolean validated() {
        return validated;
    }

    static boolean blocked() {
        return blocked;
    }

    /** null when not known yet. */
    static Boolean serverOk() {
        return serverOk;
    }

    private static SharedPreferences prefs(Context c) {
        return c.getSharedPreferences(JournalStore.PREFS, Context.MODE_PRIVATE);
    }

    /** At most 3 of a kind in 10 minutes and 20 an hour; what is held back is counted and said with the next. */
    private static boolean allow(String kind) {
        long now = SystemClock.elapsedRealtime();
        List<Long> k = said.get(kind);
        if (k == null) said.put(kind, k = new ArrayList<>());
        for (Iterator<Long> it = k.iterator(); it.hasNext(); ) if (now - it.next() > 10 * 60_000L) it.remove();
        for (Iterator<Long> it = saidHour.iterator(); it.hasNext(); ) if (now - it.next() > 60 * 60_000L) it.remove();
        if (k.size() >= 3 || saidHour.size() >= 20) {
            unsaid += 1;
            return false;
        }
        k.add(now);
        saidHour.add(now);
        return true;
    }

    private static void say(Context c, String level, String kind, String msg, JSONObject d, int flags) {
        if ((flags & JournalStore.PIN) == 0 && !allow(kind)) return;
        if (unsaid > 0) {
            msg = msg + " (ועוד " + unsaid + " שינויים ברשת שלא נרשמו בנפרד)";
            unsaid = 0;
        }
        BoxJournal.note(c, level, kind, msg, d, flags);
    }

    private static Context app;

    /** Starts watching, from the journal's start. Safe to call again. */
    static synchronized void start(Context context) {
        if (started) return;
        started = true;
        final Context c = context.getApplicationContext();
        app = c;
        try {
            thread = new HandlerThread("box-netwatch");
            thread.start();
            h = new Handler(thread.getLooper());
            ConnectivityManager cm = (ConnectivityManager) c.getSystemService(Context.CONNECTIVITY_SERVICE);
            if (cm == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
            register(cm, new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_ETHERNET).build(), eth);
            register(cm, new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_WIFI).build(), wifi);
            register(cm, new NetworkRequest.Builder().addTransportType(NetworkCapabilities.TRANSPORT_VPN)
                .removeCapability(NetworkCapabilities.NET_CAPABILITY_NOT_VPN).build(), vpn);
            cm.registerDefaultNetworkCallback(defaultCallback, h);
            // How things stood when the app came up is the starting point, not a change.
            h.postDelayed(() -> {
                checkLink(eth);
                checkLink(wifi);
                checkLink(vpn);
            }, LINK_QUIET_MS + 500);
        } catch (Throwable t) {
            Log.w(TAG, "Could not watch the network: " + t.getMessage());
        }
    }

    private static void register(ConnectivityManager cm, NetworkRequest request, Link link) {
        try {
            cm.registerNetworkCallback(request, new ConnectivityManager.NetworkCallback() {
                @Override
                public void onAvailable(Network network) {
                    try {
                        if (!link.verdicts.containsKey(network)) link.verdicts.put(network, "unvalidated");
                        h.removeCallbacks(link.linkCheck);
                        h.postDelayed(link.linkCheck, LINK_QUIET_MS);
                    } catch (Throwable ignored) { /* the board goes on */ }
                }

                @Override
                public void onLost(Network network) {
                    try {
                        link.verdicts.remove(network);
                        h.removeCallbacks(link.linkCheck);
                        h.postDelayed(link.linkCheck, LINK_QUIET_MS);
                    } catch (Throwable ignored) { /* the board goes on */ }
                }

                @Override
                public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
                    try {
                        if (link == vpn) return;
                        // Only whether the internet is reached: signal strength and speed change all the time and say nothing.
                        String v = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED) ? "ok"
                            : caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_CAPTIVE_PORTAL) ? "portal" : "unvalidated";
                        String before = link.verdict();
                        link.verdicts.put(network, v);
                        if (!link.verdict().equals(before) || !link.verdict().equals(link.reportedVerdict)) {
                            h.removeCallbacks(link.verdictCheck);
                            h.postDelayed(link.verdictCheck, "unvalidated".equals(link.verdict()) ? NO_INTERNET_MS : 1_000L);
                        }
                    } catch (Throwable ignored) { /* the board goes on */ }
                }

                @Override
                public void onLinkPropertiesChanged(Network network, LinkProperties lp) {
                    try {
                        if (link == vpn) return;
                        String fp = fingerprint(lp);
                        if (fp.isEmpty() || fp.equals(link.fp)) return;
                        String before = link.fp;
                        link.fp = fp;
                        if (before.isEmpty()) return;
                        say(app, "info", "box-net-link", "כתובת הקופסה " + (link == eth ? "בכבל הרשת" : "ברשת האלחוטית") + " השתנתה (ייתכן שהנתב הופעל מחדש)",
                            new JSONObject().put("before", before).put("now", fp), 0);
                    } catch (Throwable ignored) { /* the board goes on */ }
                }
            }, h);
        } catch (Throwable t) {
            Log.w(TAG, "Could not watch " + link.code + ": " + t.getMessage());
        }
    }

    /** Interface, IPv4 addresses, gateway, name servers, address server, private name server (IPv6 left out: it changes on its own). */
    private static String fingerprint(LinkProperties lp) {
        StringBuilder s = new StringBuilder(String.valueOf(lp.getInterfaceName())).append('|');
        for (LinkAddress a : lp.getLinkAddresses()) if (a.getAddress() instanceof Inet4Address) s.append(a.toString()).append(',');
        s.append('|');
        for (RouteInfo r : lp.getRoutes()) {
            InetAddress g = r.getGateway();
            if (r.isDefaultRoute() && g instanceof Inet4Address) s.append(g.getHostAddress()).append(',');
        }
        s.append('|');
        for (InetAddress d : lp.getDnsServers()) if (d instanceof Inet4Address) s.append(d.getHostAddress()).append(',');
        s.append('|');
        if (Build.VERSION.SDK_INT >= 30 && lp.getDhcpServerAddress() != null) s.append(lp.getDhcpServerAddress().getHostAddress());
        s.append('|');
        if (Build.VERSION.SDK_INT >= 28 && lp.getPrivateDnsServerName() != null) s.append(lp.getPrivateDnsServerName());
        return s.toString();
    }

    private static void checkLink(Link link) {
        try {
            boolean up = link.live() > 0;
            long now = SystemClock.elapsedRealtime();
            if (link.reportedUp == null) {
                // How it stood when the app came up: the starting point, and no "down since" to count from.
                link.reportedUp = up;
                link.downSinceEl = 0;
                return;
            }
            if (up == link.reportedUp) return;
            link.reportedUp = up;
            if (!up) {
                link.downSinceEl = now;
                link.reportedVerdict = "";
                String msg = link == eth ? "כבל הרשת התנתק (הכבל נשלף, הנתב כבה או שהנתב לא נתן כתובת)"
                    : link == wifi ? "הרשת האלחוטית התנתקה" : "הרשת הפרטית לניהול מרחוק נפלה";
                say(app, "warn", link.kind, msg, new JSONObject().put("link", link.code).put("up", false), 0);
            } else {
                long since = link.downSinceEl;
                String back = since > 0 ? " אחרי " + JournalStore.span(now - since) : "";
                String msg = since <= 0
                    ? (link == eth ? "כבל הרשת התחבר" : link == wifi ? "הרשת האלחוטית התחברה" : "הרשת הפרטית לניהול מרחוק עלתה")
                    : (link == eth ? "כבל הרשת חזר" + back : link == wifi ? "הרשת האלחוטית חזרה" + back : "הרשת הפרטית לניהול מרחוק עלתה שוב" + back);
                say(app, "info", link.kind, msg, new JSONObject().put("link", link.code).put("up", true), 0);
                BoxState.beatSoon(app);
            }
            if (link != vpn) BoxEvidence.netSnapshot(app, link.code + (up ? " up" : " down"));
        } catch (Throwable t) {
            Log.w(TAG, "Link check failed: " + t.getMessage());
        }
    }

    private static void checkVerdict(Link link) {
        try {
            String v = link.verdict();
            if (v.equals(link.reportedVerdict) || v.isEmpty()) return;
            String before = link.reportedVerdict;
            link.reportedVerdict = v;
            long now = SystemClock.elapsedRealtime();
            if ("ok".equals(v)) {
                if (before.isEmpty()) return; // the starting point, or the link just came back (its own line says so)
                long since = link.badSinceEl;
                link.badSinceEl = 0;
                say(app, "info", "box-net-internet", "האינטרנט דרך " + link.name + " חזר" + (since > 0 ? " אחרי " + JournalStore.span(now - since) : ""),
                    new JSONObject().put("link", link.code).put("verdict", v), 0);
                BoxState.beatSoon(app);
            } else {
                if (link.badSinceEl == 0) link.badSinceEl = now - ("unvalidated".equals(v) ? NO_INTERNET_MS : 0);
                String msg = "portal".equals(v) ? (link == eth ? "כבל הרשת דורש אישור בדף כניסה, ולכן אין דרכו אינטרנט" : "הרשת האלחוטית דורשת אישור בדף כניסה, ולכן אין דרכה אינטרנט")
                    : link == eth ? "כבל הרשת מחובר לנתב, אבל אין דרכו אינטרנט; כנראה תקלה בנתב או אצל ספק האינטרנט"
                    : "הרשת האלחוטית מחוברת, אבל אין דרכה אינטרנט; כנראה תקלה בנתב או אצל ספק האינטרנט";
                say(app, "warn", "box-net-internet", msg, new JSONObject().put("link", link.code).put("verdict", v), 0);
                BoxEvidence.netSnapshot(app, link.code + " " + v);
            }
        } catch (Throwable t) {
            Log.w(TAG, "Verdict check failed: " + t.getMessage());
        }
    }

    /** The physical way under everything: the one that reaches the internet, else the one that is there. */
    private static Link physical() {
        if ("ok".equals(eth.verdict())) return eth;
        if ("ok".equals(wifi.verdict())) return wifi;
        if (eth.live() > 0) return eth;
        if (wifi.live() > 0) return wifi;
        return null;
    }

    private static final Runnable wayCheck = NetWatch::checkWay;
    private static final Runnable noneCheck = NetWatch::checkNone;

    private static void checkWay() {
        try {
            if (way.isEmpty() || "-".equals(way)) return;
            Link p = physical();
            String key = way + (p == null ? "" : p.code);
            if (key.equals(wayKeySaid)) return;
            boolean first = wayKeySaid.isEmpty();
            wayKeySaid = key;
            String name = "V".equals(way) ? "הרשת הפרטית" + (p == null ? "" : " (מעל " + p.name + ")")
                : "E".equals(way) ? "כבל הרשת" : "W".equals(way) ? "הרשת האלחוטית" : "חיבור אחר";
            say(app, first || "E".equals(p == null ? way : p.code) ? "info" : "warn", "box-net-way",
                (first ? "התקשורת של הלוח עוברת דרך " : "התקשורת של הלוח עוברת עכשיו דרך ") + name,
                new JSONObject().put("isVpn", "V".equals(way)).put("underlying", p == null ? "" : p.code).put("validated", validated).put("blocked", blocked), 0);
        } catch (Throwable t) {
            Log.w(TAG, "Way check failed: " + t.getMessage());
        }
    }

    /** No default network for 5 seconds: said, and the moment kept (in the preferences: it outlives the process). */
    private static void checkNone() {
        try {
            if (defaultNet != null) return;
            SharedPreferences p = prefs(app);
            if (p.getLong("none_since_el", 0) != 0) return;
            way = "-";
            wayKeySaid = "";
            p.edit().putLong("none_since_el", SystemClock.elapsedRealtime()).putString("none_boot", JournalStore.bootKey(app)).apply();
            say(app, "warn", "box-net-way", "אין לקופסה שום חיבור לרשת", null, 0);
        } catch (Throwable t) {
            Log.w(TAG, "None check failed: " + t.getMessage());
        }
    }

    private static final ConnectivityManager.NetworkCallback defaultCallback = new ConnectivityManager.NetworkCallback() {
        @Override
        public void onAvailable(Network network) {
            defaultNet = network;
        }

        @Override
        public void onCapabilitiesChanged(Network network, NetworkCapabilities caps) {
            try {
                defaultNet = network;
                String now = caps.hasTransport(NetworkCapabilities.TRANSPORT_VPN) ? "V"
                    : caps.hasTransport(NetworkCapabilities.TRANSPORT_ETHERNET) ? "E"
                    : caps.hasTransport(NetworkCapabilities.TRANSPORT_WIFI) ? "W" : "O";
                validated = caps.hasCapability(NetworkCapabilities.NET_CAPABILITY_VALIDATED);
                SharedPreferences p = prefs(app);
                long noneSince = p.getLong("none_since_el", 0);
                if (noneSince != 0) {
                    boolean sameBoot = JournalStore.bootKey(app).equals(p.getString("none_boot", ""));
                    p.edit().remove("none_since_el").remove("none_boot").apply();
                    say(app, "info", "box-net-way", "החיבור לרשת חזר" + (sameBoot ? " אחרי " + JournalStore.span(SystemClock.elapsedRealtime() - noneSince) : ""), null, 0);
                    BoxState.beatSoon(app);
                }
                way = now;
                h.removeCallbacks(wayCheck);
                h.postDelayed(wayCheck, 3_000L);
            } catch (Throwable ignored) { /* the board goes on */ }
        }

        @Override
        public void onLost(Network network) {
            try {
                if (network.equals(defaultNet)) defaultNet = null;
                h.removeCallbacks(noneCheck);
                h.postDelayed(noneCheck, LINK_QUIET_MS);
            } catch (Throwable ignored) { /* the board goes on */ }
        }

        @Override
        public void onBlockedStatusChanged(Network network, boolean isBlocked) {
            try {
                blocked = isBlocked;
                SharedPreferences p = prefs(app);
                if (isBlocked) {
                    // Said only once it lasts 10 seconds: an app that has just come up in the background is
                    // blocked for a moment as a matter of course (seen on the emulator: blocked, then free a second later).
                    if (p.getBoolean("blocked", false) || blockStartEl != 0) return;
                    blockStartEl = SystemClock.elapsedRealtime();
                    blockStartWall = System.currentTimeMillis();
                    h.removeCallbacks(blockCheck);
                    h.postDelayed(blockCheck, BLOCK_QUIET_MS);
                    return;
                }
                h.removeCallbacks(blockCheck);
                blockStartEl = 0;
                if (!p.getBoolean("blocked", false)) return;
                boolean sameBoot = JournalStore.bootKey(app).equals(p.getString("blocked_boot", ""));
                long since = p.getLong("blocked_el", 0);
                p.edit().putBoolean("blocked", false).remove("blocked_el").remove("blocked_boot").apply();
                say(app, "info", "box-net-blocked", sameBoot && since > 0
                    ? "החסימה של האינטרנט לאפליקציה הוסרה אחרי " + JournalStore.span(SystemClock.elapsedRealtime() - since)
                    : "החסימה של האינטרנט לאפליקציה הוסרה", powerDetails(false), 0);
                BoxState.beatSoon(app);
                BoxEvidence.netSnapshot(app, "unblocked");
            } catch (Throwable ignored) { /* the board goes on */ }
        }
    };

    private static final long BLOCK_QUIET_MS = 10_000L;
    private static long blockStartEl = 0, blockStartWall = 0;

    /** A block that lasted: said at the moment it began, and kept in the preferences (it outlives the process). */
    private static final Runnable blockCheck = () -> {
        try {
            if (!blocked || blockStartEl == 0) return;
            prefs(app).edit().putBoolean("blocked", true).putLong("blocked_el", blockStartEl)
                .putString("blocked_boot", JournalStore.bootKey(app)).apply();
            say(app, "warn", "box-net-blocked", "ב-" + JournalStore.hhmm(blockStartWall)
                + " המערכת חסמה לאפליקציה את האינטרנט, אף שהרשת עצמה עבדה", powerDetails(true), JournalStore.PIN);
            BoxEvidence.netSnapshot(app, "blocked");
        } catch (Throwable ignored) { /* the board goes on */ }
    };

    private static JSONObject powerDetails(boolean isBlocked) {
        JSONObject d = new JSONObject();
        try {
            d.put("blocked", isBlocked);
            PowerManager pm = (PowerManager) app.getSystemService(Context.POWER_SERVICE);
            if (pm != null) {
                d.put("interactive", pm.isInteractive()).put("idle", pm.isDeviceIdleMode());
                if (Build.VERSION.SDK_INT >= 33) d.put("lps", pm.isLowPowerStandbyEnabled());
            }
        } catch (Exception ignored) { /* the message is enough */ }
        return d;
    }

    /* -------------------------------------------------------------- server -- */

    /** Thrown for an answer that is not 2xx, so that the kind of failure can be told. */
    static final class HttpError extends Exception {
        final int status;

        HttpError(int status, String body) {
            super("the server answered " + status + ": " + body);
            this.status = status;
        }
    }

    /** What kind of failure, in a word the journal keeps (dns, timeout, tls, server, refused, other). */
    static String errClass(Throwable t) {
        if (t instanceof UnknownHostException) return "dns";
        if (t instanceof SocketTimeoutException) return "timeout";
        if (t instanceof javax.net.ssl.SSLException) return "tls";
        if (t instanceof ConnectException) return "refused";
        if (t instanceof HttpError) return ((HttpError) t).status >= 500 ? "server" : "http";
        return "other";
    }

    static String errHe(String cls) {
        switch (cls) {
            case "dns": return "בירור הכתובת של השרת נכשל";
            case "timeout": return "פג הזמן לחיבור";
            case "tls": return "החיבור המאובטח נכשל";
            case "refused": return "החיבור נדחה";
            case "server": return "השרת החזיר שגיאה";
            case "http": return "השרת סירב לבקשה";
            default: return "תקלה בחיבור";
        }
    }

    /**
     * Every request the app makes to the board's server reports here. A line when "the server answers"
     * flips: 3 failures in a row (or two, 90 seconds apart), and when it answers again.
     */
    static synchronized void serverReport(String source, boolean ok, String errClass, long ms) {
        try {
            Context c = BoardApp.context();
            if (c == null) return;
            long now = SystemClock.elapsedRealtime();
            if (ok) {
                if (serverDown) {
                    BoxJournal.note(c, "info", "box-net-server", "השרת עונה שוב" + (serverDownSinceEl > 0 ? " (אחרי " + JournalStore.span(now - serverDownSinceEl) + ")" : ""),
                        new JSONObject().put("source", source).put("ms", ms), 0);
                }
                serverDown = false;
                serverOk = true;
                fails = 0;
                firstFailEl = 0;
                return;
            }
            fails += 1;
            if (firstFailEl == 0) firstFailEl = now;
            if (serverDown || !(fails >= 3 || (fails >= 2 && now - firstFailEl >= 90_000L))) return;
            serverDown = true;
            serverOk = false;
            serverDownSinceEl = firstFailEl;
            // With no network at all the link lines say it; this line is for "there is a network, and the server is not there".
            if ("-".equals(way)) return;
            BoxJournal.note(c, "warn", "box-net-server", "השרת של הלוח לא ענה ל-" + fails + " פניות ברצף: " + errHe(errClass),
                new JSONObject().put("source", source).put("error", errClass).put("ms", ms), 0);
        } catch (Throwable ignored) {
            // The request's own result stands.
        }
    }

    /**
     * From the state tick, once a minute: the app's own "is there internet" (OfflineStore.online, which the
     * board's copy relies on) against what the cable and the Wi-Fi say. Not changed in 1.53 - only recorded.
     */
    static void checkDisagree(Context context) {
        if (h == null) return;
        final Context c = context.getApplicationContext();
        final boolean appOnline = OfflineStore.online(c);
        h.post(() -> {
            try {
                boolean present = eth.live() > 0 || wifi.live() > 0;
                boolean physOk = "ok".equals(eth.verdict()) || "ok".equals(wifi.verdict());
                boolean disagree = present && appOnline != physOk;
                if (!disagree) {
                    disagreeMinutes = 0;
                    disagreeSaid = false;
                    return;
                }
                disagreeMinutes += 1;
                if (disagreeMinutes < 2 || disagreeSaid) return;
                disagreeSaid = true;
                say(c, "info", "box-net-internet", appOnline
                    ? "האפליקציה חושבת שיש אינטרנט, אבל לפי בדיקת המערכת אין אינטרנט בכבל וברשת האלחוטית"
                    : "האפליקציה חושבת שאין אינטרנט, אף שלפי בדיקת המערכת יש אינטרנט דרך " + (physical() == null ? "הרשת" : physical().name),
                    new JSONObject().put("appOnline", appOnline).put("way", way), 0);
            } catch (Throwable ignored) { /* the board goes on */ }
        });
    }
}
