#!/usr/bin/env node
/**
 * tv-control.mjs — see and drive the board running on the Android TV.
 *
 * Two channels, because they reach different things:
 *
 *   ADB  (adb shell ...)  the device: install, launch, remote-control keys,
 *                         full-screen screenshots, native logs.
 *   CDP  (DevTools)       inside the WebView: DOM text, run JavaScript, console,
 *                         network, page screenshots. uiautomator cannot see
 *                         any of this - the WebView is opaque to it.
 *
 * CDP needs `webContentsDebuggingEnabled` in capacitor.config.tv.ts (on by
 * default for this app) and an authorised ADB connection. No npm packages:
 * Node 22+ ships a global WebSocket.
 *
 * Usage (from the repo root):
 *   node scripts/tv-control.mjs status                 device, app, page, sync state
 *   node scripts/tv-control.mjs text                   visible text of the page
 *   node scripts/tv-control.mjs eval "<js>"            run JS in the page, print result
 *   node scripts/tv-control.mjs console [seconds]      stream console output (default 30)
 *   node scripts/tv-control.mjs network [seconds]      log requests/responses (default 30)
 *   node scripts/tv-control.mjs shot <file.png>        screenshot of the whole TV screen
 *   node scripts/tv-control.mjs key <up|down|left|right|ok|back|home|menu> [times]
 *   node scripts/tv-control.mjs reload                 reload the page (keeps the app)
 *   node scripts/tv-control.mjs restart                force-stop and relaunch the app
 *   node scripts/tv-control.mjs install [apk]          install (default: release APK) + launch
 *   node scripts/tv-control.mjs autostart              allow the board to reopen after power-on
 *   node scripts/tv-control.mjs setup                  autostart + updates + signage, for a screen already out there
 *   node scripts/tv-control.mjs updates                let the app install its own updates
 *   node scripts/tv-control.mjs signage                stop Android's screensaver covering the board
 *   node scripts/tv-control.mjs kiosk                  the board is the home screen: nothing else on the TV (needs app 1.42+)
 *   node scripts/tv-control.mjs unkiosk                the TV's own home screen back, and the apps kiosk switched off
 *   node scripts/tv-control.mjs lock                   (part of kiosk) every other app on the box switched off
 *   node scripts/tv-control.mjs net                    the cable, the Wi-Fi, which one is in use (the two ways onto the internet)
 *   node scripts/tv-control.mjs check                  the setup board: every step of a box ready for a wall, each marked done or not (in Hebrew)
 *   node scripts/tv-control.mjs id                     which box this is: its serial number (on the sticker under it, "SN"), its name, its Wi-Fi card
 *   node scripts/tv-control.mjs name "<name>"          gives the box a name of its own (shown in its settings, on the router, on the remote-access list)
 *   node scripts/tv-control.mjs nosleep                the box never goes to sleep by itself (all its sleep timers, standby, CEC)
 *   node scripts/tv-control.mjs remote [on|off]       commands for the box from the server, from anywhere (see scripts/tv-box.mjs)
 *   node scripts/tv-control.mjs pause [minutes]       the guard that brings the board back lets the box be (default 30; 0 ends it)
 *   node scripts/tv-control.mjs sysupdates [off|on]   the box's own system updates (its maker's and Google's) only when the owner says so
 *
 * Device: the single device in `adb devices`, or TV_ADB=192.168.33.10:41289.
 * The wireless-debugging port changes when the TV reboots; if nothing is
 * connected, run `adb connect <ip>:<port>` with the port shown on the TV.
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import os from "node:os";

const APP_ID = process.env.TV_APP_ID || "com.ticnutai.bsr3synagogue.tv";
/** The home screens a TV box comes with, switched off in kiosk mode. */
// NOT Google TV's setupwraith ("recovery" home): switched off on the Xiaomi box (10.12.2026) it took the box's Wi-Fi
// with it - the box never joined its network again. The board holds the home role; that is enough.
// Nor Google TV's own home (launcherx): with it off, setupwraith's recovery comes up as the home screen at every
// boot, tries to switch it on again, cannot, and the box never gets past the starting animation (the Xiaomi box,
// 17.12.2026). It stays on, behind the board, which holds the home role.
const LAUNCHERS = ["com.google.android.tvlauncher", "com.android.tv.launcher"];
/**
 * What stays usable on a box that shows only the board (kiosk): the board, the
 * box's settings (the Wi-Fi), and what Android itself needs to run and to
 * update the board. Every other app that can be opened from the remote - the
 * YouTube button put YouTube's welcome screen on a synagogue's wall for hours
 * (אפי קפיטל, 9.12.2026) - is switched off, and switched on again by `unkiosk`.
 */
const KIOSK_KEEP = [
  // Any box's own settings, whatever its maker called them (com.droidlogic.tv.settings on the MECOOL).
  /settings/i,
  // The private network the box is reached through from anywhere (Tailscale): without it the box
  // is out of reach again the moment nobody is in the building.
  /^com\.tailscale\./,
  /^com\.android\.tv\.settings$/, /^com\.android\.settings$/, /^com\.google\.android\.tv\.settings/,
  /^com\.android\.vending$/, /^com\.google\.android\.gms$/, /packageinstaller$/, /permissioncontroller$/,
  /webview/, /^com\.android\.systemui$/, /inputmethod|\.ime$|keyboard/,
  // Google TV's home and its setup-recovery: either one off takes the Xiaomi box's Wi-Fi or its boot (see LAUNCHERS).
  /^com\.google\.android\.apps\.tv\.launcherx$/, /^com\.google\.android\.tungsten\.setupwraith$/,
];
/**
 * What keeps a box awake (`nosleep`); the same list as the app's BoxShell.KEEP_AWAKE, which applies it
 * at every start. Each line on its own: a box without CEC, or an Android without a setting, skips it.
 */
const NOSLEEP = [
  "settings put global low_power_standby_enabled 0",
  "settings put secure attentive_timeout -1",
  "settings put secure sleep_timeout -1",
  "settings put system screen_off_timeout 2147483647",
  "settings put global stay_on_while_plugged_in 7",
  "settings put secure screensaver_enabled 0",
  // The Wi-Fi kept on beside the cable, for the box to move to when the cable has no internet (the app's NetFailover).
  "svc wifi enable",
  // No power saving of any kind (the gabbai, 10.12.2026): battery saver off, the system's deep sleep (doze) off,
  // and the board exempt from every limit on apps in the background.
  "settings put global low_power 0",
  "dumpsys deviceidle disable >/dev/null 2>&1 || true",
  `dumpsys deviceidle whitelist +${process.env.TV_APP_ID || "com.ticnutai.bsr3synagogue.tv"} >/dev/null 2>&1 || true`,
  `am set-standby-bucket ${process.env.TV_APP_ID || "com.ticnutai.bsr3synagogue.tv"} active >/dev/null 2>&1 || true`,
  `cmd appops set ${process.env.TV_APP_ID || "com.ticnutai.bsr3synagogue.tv"} RUN_ANY_IN_BACKGROUND allow >/dev/null 2>&1 || true`,
  "cmd hdmi_control cec_setting set power_control_mode none >/dev/null 2>&1 || true",
  "cmd hdmi_control cec_setting set power_state_change_on_active_source_lost none >/dev/null 2>&1 || true",
];
/** Where the box itself remembers what kiosk switched off, for `unkiosk`. */
const KIOSK_OFF_KEY = "shul_tv_kiosk_off";
/** The box makers' own system updaters `sysupdates off` switches off (whichever of them the box has). */
const SYSTEM_UPDATERS = ["com.xiaomi.mitv.updateservice", "com.droidlogic.otaupgrade", "com.amlogic.otaupgrade", "com.android.otaupdate"];
/** What `sysupdates off` switched off, so that `sysupdates on` gives back exactly that. */
const SYSUPDATES_OFF_KEY = "shul_tv_sysupdates_off";
const CDP_PORT = Number(process.env.TV_CDP_PORT || 9222);
const DEFAULT_APK = "android-tv/app/build/outputs/apk/release/app-release.apk";

/* -------------------------------------------------------------------- adb */

function findAdb() {
  const candidates = [
    process.env.ADB,
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, "platform-tools", "adb.exe"),
    process.env.ANDROID_HOME && path.join(process.env.ANDROID_HOME, "platform-tools", "adb"),
    path.join(os.homedir(), "AppData", "Local", "Android", "Sdk", "platform-tools", "adb.exe"),
  ].filter(Boolean);
  return candidates.find((p) => fs.existsSync(p)) || "adb";
}
const ADB = findAdb();

function adbRaw(args, opts = {}) {
  return execFileSync(ADB, args, { encoding: opts.binary ? undefined : "utf8", maxBuffer: 64e6, ...opts });
}

function pickDevice() {
  if (process.env.TV_ADB) return process.env.TV_ADB;
  const lines = adbRaw(["devices"]).split(/\r?\n/).slice(1).filter((l) => /\tdevice$/.test(l));
  if (lines.length === 1) return lines[0].split("\t")[0];
  if (lines.length === 0)
    die("No authorised device. On the TV: Settings > Developer options > Wireless debugging; then `adb connect <ip>:<port>`.");
  die(`Several devices connected (${lines.map((l) => l.split("\t")[0]).join(", ")}). Set TV_ADB=<ip:port>.`);
}

let device;
const adb = (...args) => adbRaw(["-s", device, ...args]);
const shell = (cmd) => adb("shell", cmd).replace(/\r/g, "").trim();

function die(msg) {
  console.error(`\nSTOP: ${msg}\n`);
  process.exit(1);
}

function appPid() {
  const out = shell(`pidof ${APP_ID} || true`);
  return out ? out.split(/\s+/)[0] : null;
}

/* -------------------------------------------------------------------- cdp */

// Forwards the WebView's devtools socket and returns the page target. The
// socket name embeds the PID, so this is redone on every call: the app may
// have been restarted since the last one.
async function pageTarget() {
  const pid = appPid();
  if (!pid) die(`${APP_ID} is not running. Try: node scripts/tv-control.mjs restart`);
  const sockets = shell("cat /proc/net/unix | grep devtools_remote || true");
  const socket = `webview_devtools_remote_${pid}`;
  if (!sockets.includes(socket))
    die(
      "The WebView debug socket is closed. The installed APK was built without webContentsDebuggingEnabled - rebuild (npm run tv:apk:release) and reinstall.",
    );
  adb("forward", `tcp:${CDP_PORT}`, `localabstract:${socket}`);
  const res = await fetch(`http://127.0.0.1:${CDP_PORT}/json`, { signal: AbortSignal.timeout(10_000) });
  const targets = await res.json();
  const page = targets.find((t) => t.type === "page");
  if (!page) die(`No page target on the socket (got: ${targets.map((t) => t.type).join(", ") || "none"}).`);
  return page;
}

// Minimal CDP client: one WebSocket, request/response by id, events by method.
async function cdp() {
  const page = await pageTarget();
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error("could not open the DevTools WebSocket"));
  });
  let nextId = 1;
  const pending = new Map();
  const listeners = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject, timer } = pending.get(msg.id);
      pending.delete(msg.id);
      // Without this the timeout timer kept Node alive after the answer had
      // arrived: every command printed its result, then hung for the full
      // timeout (up to 120 s) before exiting.
      clearTimeout(timer);
      msg.error ? reject(new Error(msg.error.message)) : resolve(msg.result);
    } else if (msg.method) {
      for (const fn of listeners.get(msg.method) || []) fn(msg.params);
    }
  };
  return {
    page,
    send(method, params = {}) {
      const id = nextId++;
      ws.send(JSON.stringify({ id, method, params }));
      return new Promise((resolve, reject) => {
        // Evaluated code may legitimately wait (e.g. for the next slide, which
        // is up to a full 60s rotation away); protocol calls should not.
        const limit = method === "Runtime.evaluate" ? 120_000 : 20_000;
        const timer = setTimeout(() => {
          if (pending.delete(id)) reject(new Error(`${method} timed out after ${limit / 1000}s`));
        }, limit);
        pending.set(id, { resolve, reject, timer });
      });
    },
    on(method, fn) {
      listeners.set(method, [...(listeners.get(method) || []), fn]);
    },
    close() {
      ws.close();
    },
  };
}

async function evaluate(client, expression) {
  const r = await client.send("Runtime.evaluate", {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
  return r.result.value;
}

/* --------------------------------------------------------------- commands */

const KEYS = {
  up: "KEYCODE_DPAD_UP",
  down: "KEYCODE_DPAD_DOWN",
  left: "KEYCODE_DPAD_LEFT",
  right: "KEYCODE_DPAD_RIGHT",
  ok: "KEYCODE_DPAD_CENTER",
  enter: "KEYCODE_ENTER",
  back: "KEYCODE_BACK",
  home: "KEYCODE_HOME",
  menu: "KEYCODE_MENU",
};

const commands = {
  async status() {
    const model = shell("getprop ro.product.model");
    const android = shell("getprop ro.build.version.release");
    const version = (shell(`dumpsys package ${APP_ID} | grep versionName || true`).match(/versionName=(\S+)/) || [])[1];
    const top = shell("dumpsys activity activities | grep topResumedActivity || true");
    console.log(`device   : ${device}  (${model}, Android ${android})`);
    console.log(`app      : ${version ? `installed, version ${version}` : "NOT installed"}`);
    console.log(`running  : ${appPid() ? `yes, pid ${appPid()}` : "no"}`);
    console.log(`on screen: ${top.includes(APP_ID) ? "yes (foreground)" : top.replace(/.*\{[^ ]+ [^ ]+ /, "").replace(/ t\d+\}.*/, "") || "?"}`);
    const overlay = shell(`appops get ${APP_ID} SYSTEM_ALERT_WINDOW || true`);
    console.log(`autostart: ${/allow/.test(overlay) ? "enabled" : "NOT enabled - run: node scripts/tv-control.mjs autostart"}`);
    if (!appPid()) return;
    const c = await cdp();
    const info = await evaluate(
      c,
      `({
        title: document.title,
        heading: document.querySelector('.tv-slide-heading')?.childNodes[0]?.textContent?.trim() ?? null,
        slide: [...document.querySelectorAll('.tv-dot')].findIndex(d => d.classList.contains('is-active')) + 1,
        slides: document.querySelectorAll('.tv-dot').length,
        sync: document.querySelector('.tv-status')?.textContent?.trim() ?? null,
        online: navigator.onLine,
        snapshots: Object.keys(localStorage).filter(k => k.startsWith('shul-tv-snapshot:')).length,
        viewport: innerWidth + 'x' + innerHeight,
      })`,
    );
    c.close();
    console.log(`page     : ${info.title}`);
    console.log(`slide    : ${info.slide}/${info.slides}  "${info.heading}"`);
    console.log(`sync     : ${info.sync}   (navigator.onLine=${info.online})`);
    console.log(`offline  : ${info.snapshots} data snapshots saved on the box`);
    console.log(`viewport : ${info.viewport}`);
  },

  async text() {
    const c = await cdp();
    console.log(await evaluate(c, "document.body.innerText"));
    c.close();
  },

  async eval(expression) {
    if (!expression) die('usage: eval "<javascript>"');
    const c = await cdp();
    const value = await evaluate(c, expression);
    console.log(typeof value === "string" ? value : JSON.stringify(value, null, 2));
    c.close();
  },

  async console(seconds = "30") {
    const c = await cdp();
    c.on("Runtime.consoleAPICalled", (p) =>
      console.log(`[${p.type}] ${p.args.map((a) => a.value ?? a.description ?? a.type).join(" ")}`),
    );
    c.on("Runtime.exceptionThrown", (p) =>
      console.log(`[EXCEPTION] ${p.exceptionDetails.exception?.description || p.exceptionDetails.text}`),
    );
    c.on("Log.entryAdded", (p) => console.log(`[${p.entry.level}] ${p.entry.text} ${p.entry.url || ""}`));
    await c.send("Runtime.enable");
    await c.send("Log.enable");
    console.log(`listening for ${seconds}s ...`);
    await new Promise((r) => setTimeout(r, Number(seconds) * 1000));
    c.close();
  },

  async network(seconds = "30") {
    const c = await cdp();
    const started = new Map();
    c.on("Network.requestWillBeSent", (p) => started.set(p.requestId, { url: p.request.url, method: p.request.method, t: p.timestamp }));
    c.on("Network.responseReceived", (p) => {
      const s = started.get(p.requestId);
      const ms = s ? Math.round((p.timestamp - s.t) * 1000) : "?";
      console.log(`${String(p.response.status).padEnd(4)} ${String(ms).padStart(5)}ms  ${s?.method ?? ""} ${p.response.url.slice(0, 140)}`);
    });
    c.on("Network.loadingFailed", (p) => console.log(`FAIL        ${started.get(p.requestId)?.url ?? p.requestId}  ${p.errorText}`));
    c.on("Network.webSocketCreated", (p) => console.log(`WS          ${p.url.slice(0, 140)}`));
    await c.send("Network.enable");
    console.log(`listening for ${seconds}s ...`);
    await new Promise((r) => setTimeout(r, Number(seconds) * 1000));
    c.close();
  },

  async shot(file) {
    if (!file) die("usage: shot <file.png>");
    fs.writeFileSync(file, adbRaw(["-s", device, "exec-out", "screencap", "-p"], { binary: true }));
    console.log(`saved ${file}`);
  },

  async key(name, times = "1") {
    const code = KEYS[name];
    if (!code) die(`unknown key "${name}". One of: ${Object.keys(KEYS).join(", ")}`);
    for (let i = 0; i < Number(times); i++) shell(`input keyevent ${code}`);
    console.log(`sent ${name} x${times}`);
  },

  async reload() {
    const c = await cdp();
    await c.send("Page.reload", { ignoreCache: true });
    c.close();
    console.log("page reloaded");
  },

  async restart() {
    shell(`am force-stop ${APP_ID}`);
    console.log(shell(`am start -W -n ${APP_ID}/.MainActivity`).split("\n").filter((l) => /Status|TotalTime/.test(l)).join("  "));
  },

  // Grants "display over other apps", the exemption Android 10+ requires before
  // BootReceiver may bring the board back after a power cut. Without it the
  // start is dropped silently. Survives reboots and `install -r`; an uninstall
  // clears it.
  async autostart() {
    shell(`appops set ${APP_ID} SYSTEM_ALERT_WINDOW allow`);
    // And to wake the box when it falls asleep (BoardGuard.stayAwake, app 1.50+); older Android has no such switch.
    shell(`appops set ${APP_ID} TURN_SCREEN_ON allow 2>/dev/null || true`);
    const state = shell(`appops get ${APP_ID} SYSTEM_ALERT_WINDOW`);
    console.log(`SYSTEM_ALERT_WINDOW: ${state}`);
    if (!/allow/.test(state)) die("the permission did not stick - is the APK declaring SYSTEM_ALERT_WINDOW?");
    console.log("auto-start after power-on is enabled");
  },

  /**
   * Lets the app install its own updates (the APK the board downloads from
   * tv-version.json). Without it the update is downloaded and then waits
   * forever: found on the screen of אהבת התורה (16.10.2026), which reported
   * canInstall=false while the synagogue's screen updated itself. Survives
   * reboots and `install -r`.
   */
  async updates() {
    shell(`appops set ${APP_ID} REQUEST_INSTALL_PACKAGES allow`);
    const state = shell(`appops get ${APP_ID} REQUEST_INSTALL_PACKAGES`);
    console.log(`REQUEST_INSTALL_PACKAGES: ${state}`);
    if (!/allow/.test(state)) die("the permission did not stick");
    console.log("the app installs its own updates");
  },

  /**
   * Stops Android from putting its own screensaver over the board.
   *
   * The app already holds FLAG_KEEP_SCREEN_ON, which keeps the panel lit.
   * It does not stop Android TV starting a dream: the box was found after
   * five idle minutes showing a stock photograph of a flower instead of the
   * prayer times, with the board still running perfectly underneath it.
   *
   * Nobody presses a button in front of a wall display, so "idle" is its
   * normal state and the screensaver is guaranteed to win eventually. These
   * are secure settings, which an app cannot change about itself - hence a
   * setup step here rather than something the APK could do.
   */
  async signage() {
    const settings = [
      ["secure", "screensaver_enabled", "0"],
      ["secure", "screensaver_activate_on_sleep", "0"],
      ["secure", "screensaver_activate_on_dock", "0"],
      // Not "never" - some boxes reject 0 - but longer than the box will live.
      ["system", "screen_off_timeout", "2147483647"],
    ];
    for (const [table, key, value] of settings) shell(`settings put ${table} ${key} ${value}`);

    const wrong = settings.filter(
      ([table, key, value]) => shell(`settings get ${table} ${key}`).trim() !== value,
    );
    if (wrong.length) die(`these did not stick: ${wrong.map(([, k]) => k).join(", ")}`);
    console.log("screensaver off, screen stays on - the board keeps the wall");
  },

  /**
   * Installs, and then does the two things a board is useless without.
   *
   * Both are settings a TV cannot reach from its own remote and that an app is
   * not allowed to make about itself, so they can only be done from here - and
   * being separate commands, they were things to remember. One of them was
   * missing on a box for months: without "display over other apps" Android
   * refuses to let the board reopen itself after a power cut or after the
   * system takes the app, and it refuses SILENTLY - nothing inside the app can
   * see that it has been blocked.
   *
   * So the install does them. Both are safe to repeat.
   */
  async install(apk = DEFAULT_APK) {
    if (!fs.existsSync(apk)) die(`APK not found: ${apk}  (build it: npm run tv:apk:release)`);
    const r = spawnSync(ADB, ["-s", device, "install", "-r", apk], { encoding: "utf8" });
    console.log((r.stdout + r.stderr).trim().split("\n").pop());
    if (r.status !== 0) process.exit(1);
    await commands.autostart();
    await commands.updates();
    await commands.signage();
    await commands.restart();
  },

  /**
   * The setup a screen needs, without reinstalling it.
   *
   * For the boxes already on walls: the same two steps the install now does,
   * so an existing screen can be brought up to them in one command.
   */
  /**
   * The board as the box's home screen: a synagogue's display that shows
   * nothing else. The board takes Android's home role (its HOME activity,
   * app 1.42+) and the TV launcher is switched off - so the end of a boot, the
   * Home button and any exit from the board all come back to the board, never
   * to the launcher's rows of apps and films. Undone by `unkiosk`.
   */
  async kiosk() {
    const resolve = () => shell("cmd package resolve-activity --brief -c android.intent.category.HOME -a android.intent.action.MAIN").split(/\n/).pop();
    if (!shell(`cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.HOME`).includes(APP_ID)) {
      die("the installed app cannot be the home screen yet - install 1.42 or later first");
    }
    shell(`cmd role add-role-holder android.app.role.HOME ${APP_ID}`);
    for (const launcher of LAUNCHERS) {
      if (shell(`pm list packages ${launcher}`).includes(`package:${launcher}`)) shell(`pm disable-user --user 0 ${launcher}`);
    }
    const home = resolve();
    if (!home.startsWith(APP_ID)) die(`the home screen is still ${home}`);
    console.log(`the board is the home screen (${home}); the TV launcher is off`);
    await commands.lock();
  },

  /**
   * Nothing on the box but the board: every other app that can be opened from
   * the remote (its launcher entries - YouTube, films, the shop's promotions)
   * is switched off. Part of `kiosk`; undone by `unkiosk`. The box remembers
   * what was switched off, so only those come back.
   */
  async lock() {
    const launchable = new Set();
    for (const category of ["android.intent.category.LEANBACK_LAUNCHER", "android.intent.category.LAUNCHER"]) {
      for (const line of shell(`cmd package query-activities --brief -a android.intent.action.MAIN -c ${category}`).split(/\n/)) {
        const m = line.trim().match(/^([\w.]+)\//);
        if (m) launchable.add(m[1]);
      }
    }
    const remembered = () => (shell(`settings get global ${KIOSK_OFF_KEY}`) || "").split(",").filter((x) => x !== "null" && /^[\w.]+$/.test(x));
    const off = new Set(remembered());
    for (const pkg of launchable) {
      if (pkg === APP_ID || LAUNCHERS.includes(pkg) || KIOSK_KEEP.some((re) => re.test(pkg))) continue;
      const out = shell(`pm disable-user --user 0 ${pkg} 2>&1 || true`);
      if (/disabled-user|new state: disabled/.test(out)) {
        off.add(pkg);
        console.log(`  off: ${pkg}`);
      } else console.log(`  could not switch off ${pkg}: ${out.split(/\n/).pop()}`);
    }
    shell(`settings put global ${KIOSK_OFF_KEY} "${[...off].join(",")}"`);
    console.log(`${off.size} apps are off; only the board (and the box's settings) can be opened`);
  },

  /**
   * The box never sleeps (the gabbai of אפי קפיטל, 9.12.2026: "cancel the sleep altogether"). Both boxes
   * went dark every afternoon until the night's alarm, out of reach even of the private network. What
   * can put an Android TV box to sleep, or cut an app off while its screen is dark, switched off:
   *   low_power_standby_enabled   Android 13+ on TVs: in standby, apps lose their network and wake locks
   *                               (the guard that wakes the box, and the box's own commands, with them)
   *   attentive_timeout           "inattentive sleep": the screen off after hours with no remote pressed
   *   sleep_timeout               the TV's "when inactive / energy saver" timer
   *   screen_off_timeout, stay_on_while_plugged_in, the screensaver
   *   HDMI-CEC                    the box going to sleep switching the TV off (power_control_mode), and
   *                               sleeping when the TV switches to another input
   * What each was before is kept on the box (shul_tv_nosleep_before) and printed. The app applies the same
   * at every start where the box's commands are on (BoxShell.keepAwake, 1.51+).
   */
  /**
   * The setup board (the gabbai, 10.12.2026: "a work board, a tick on every step"): every step a box on a
   * wall needs, checked on the box itself and on the server, each marked done or not. Nothing is changed.
   * The order is the order to do them in - the board as the home screen and nothing else on the TV first.
   */
  async check() {
    const g = (k) => shell(`settings get ${k}`);
    const op = (o) => shell(`appops get ${APP_ID} ${o}`);
    const serial = shell("getprop ro.serialno");
    const version = (shell(`dumpsys package ${APP_ID} 2>/dev/null | grep -m1 versionName`) || "").replace(/.*versionName=/, "").trim();
    const home = shell("cmd role get-role-holders android.app.role.HOME");
    const launchable = new Set();
    for (const category of ["android.intent.category.LEANBACK_LAUNCHER", "android.intent.category.LAUNCHER"]) {
      for (const line of shell(`cmd package query-activities --brief -a android.intent.action.MAIN -c ${category}`).split(/\n/)) {
        const m = line.trim().match(/^([\w.]+)\//);
        if (m && m[1] !== APP_ID && !KIOSK_KEEP.some((re) => re.test(m[1]))) launchable.add(m[1]);
      }
    }
    const cec = shell("cmd hdmi_control cec_setting get power_control_mode 2>/dev/null");
    const lps = g("global low_power_standby_enabled");
    const awake = g("secure attentive_timeout") === "-1" && g("secure sleep_timeout") === "-1" && Number(g("system screen_off_timeout")) > 86_400_000
      && g("global stay_on_while_plugged_in") === "7" && g("secure screensaver_enabled") === "0" && lps !== "1";
    const tailscale = shell("pm list packages com.tailscale.ipn").includes("com.tailscale.ipn");
    // The server: the screen whose box reported this serial number (app 1.56+).
    let server = null;
    try {
      const { signIn, rows } = await import("./lib/admin.mjs");
      const h = await signIn();
      const list = await rows(h, "tv_devices?select=id,name,approved,community_id,box_state,last_seen_at");
      server = list.find((d) => d.box_state?.sn === serial) ?? null;
    } catch {
      server = null;
    }
    const steps = [
      ["האפליקציה מותקנת", Boolean(version), version ? `גרסה ${version}` : "לא מותקנת"],
      ["הלוח הוא מסך הבית", home.includes(APP_ID), home || "-"],
      ["כל שאר האפליקציות כבויות", launchable.size === 0, launchable.size ? `עוד פתוחות: ${[...launchable].join(", ")}` : "רק הלוח וההגדרות"],
      ["הלוח חוזר לבד מעל כל דבר", /allow/.test(op("SYSTEM_ALERT_WINDOW")), ""],
      ["האפליקציה מתעדכנת לבד", /allow/.test(op("REQUEST_INSTALL_PACKAGES")), ""],
      ["הקופסה לא נרדמת", awake, awake ? "" : "יש טיימר שינה, כיבוי מסך או שומר מסך"],
      ["כיבוי הטלוויזיה לא מכבה את הקופסה", /none/.test(cec) || !cec, ""],
      ["המסך מצומד לבית כנסת", Boolean(server?.approved && server?.community_id), server ? server.name : "לא נמצא בשרת לפי המספר הסידורי"],
      ["שליטה מרחוק דרך השרת", server?.box_state?.shell === true, ""],
      ["לקופסה יש שם משלה", Boolean(server && server.box_state?.dn === server.name), server?.box_state?.dn ?? g("global device_name")],
      ["גישה מרחוק נוספת (תוכנת הרשת הפרטית)", tailscale, tailscale ? "" : "לא מותקנת (רשות)"],
    ];
    console.log(`\nלוח הקמה - קופסה ${serial}${server ? ` ("${server.name}")` : ""}\n`);
    for (const [name, ok, note] of steps) console.log(`${ok ? "✅" : "❌"} ${name}${note ? `  -  ${note}` : ""}`);
    console.log(`\n${steps.filter((x) => x[1]).length} מתוך ${steps.length} שלבים מוכנים`);
  },

  /** Which box this is: several boxes of the same model look alike, the serial number does not. */
  id() {
    const mac = (shell("dumpsys wifi 2>/dev/null | grep -m1 -o 'MAC: [0-9a-f:]*'") || "").replace("MAC: ", "");
    console.log(`serial number: ${shell("getprop ro.serialno")}`);
    console.log(`name:          ${shell("settings get global device_name")}`);
    console.log(`model:         ${shell("getprop ro.product.model")}`);
    console.log(`Wi-Fi card:    ${mac || "-"}`);
  },

  /** A name of its own for the box (the app also takes the screen's name from the admin site, BoxId, 1.56+). */
  name(...words) {
    const name = words.join(" ").replace(/['"\\`$]/g, "").trim();
    if (!name) {
      console.log(shell("settings get global device_name"));
      return;
    }
    shell(`settings put global device_name '${name}'; settings put secure bluetooth_name '${name}'`);
    console.log(`the box is now called: ${shell("settings get global device_name")}`);
  },

  async nosleep() {
    const read = () => ({
      low_power_standby_enabled: shell("settings get global low_power_standby_enabled"),
      attentive_timeout: shell("settings get secure attentive_timeout"),
      sleep_timeout: shell("settings get secure sleep_timeout"),
      screen_off_timeout: shell("settings get system screen_off_timeout"),
      stay_on_while_plugged_in: shell("settings get global stay_on_while_plugged_in"),
      screensaver_enabled: shell("settings get secure screensaver_enabled"),
      cec_power_control_mode: shell("cmd hdmi_control cec_setting get power_control_mode 2>&1 || true").split(/\n/).pop(),
      cec_active_source_lost: shell("cmd hdmi_control cec_setting get power_state_change_on_active_source_lost 2>&1 || true").split(/\n/).pop(),
      standby_now: shell("dumpsys power | grep -E 'mIsEnabled|mSupportedConfig' | head -2 || true").replace(/\s+/g, " ").trim(),
    });
    const before = read();
    console.log("before:", before);
    if (shell(`settings get global shul_tv_nosleep_before`) === "null") {
      shell(`settings put global shul_tv_nosleep_before '${JSON.stringify(before).replace(/'/g, "")}'`);
    }
    shell(NOSLEEP.join("; "));
    console.log("after: ", read());
    console.log("the box does not go to sleep by itself any more (power button and a TV switched off are answered by the app's guard)");
  },

  /**
   * The box's ways onto the internet: the cable, the Wi-Fi (on or off, which network, the saved ones),
   * which one it uses now and whether that one reaches the internet. For the two-way setup (NetFailover):
   * the Wi-Fi is meant to be on beside the cable.
   */
  async net() {
    console.log(shell("dumpsys connectivity | grep -e 'Active default network' -e 'NetworkAgentInfo' | sed 's/Score.*//' | head -8 || true"));
    // Whether the box can switch its cable off by a command (for a Wi-Fi that will not come up while the cable is in).
    console.log("cable service:", shell("service list | grep -i ethernet || echo none").split(/\n/)[0], "|", shell("cmd ethernet 2>&1 | head -3 || true").replace(/\s+/g, " ").slice(0, 160));
    console.log(shell("cmd wifi status 2>/dev/null | head -6 || true"));
    console.log("saved Wi-Fi networks:", shell("cmd wifi list-networks 2>/dev/null | tail -n +2 | head -8 || true") || "(none)");
    console.log(shell("ip -4 addr | grep -E 'inet ' | grep -v 127.0.0 || true"));
  },

  /**
   * The box's firmware updates only when the owner says so. The gabbai (17.12.2026): an update from the company
   * reset the box, and it hangs in the synagogue. Off: Android's "automatic system updates" off (an update that
   * comes waits for someone to install it), and the maker's own updater switched off. Google's own download lives
   * inside Play services, which cannot be switched off without breaking the box. `sysupdates on` gives it all back.
   */
  async sysupdates(state = "off") {
    if (state === "on") {
      const off = (shell(`settings get global ${SYSUPDATES_OFF_KEY}`) || "").split(",").filter((x) => x !== "null" && /^[\w.]+$/.test(x));
      for (const pkg of off) shell(`pm enable --user 0 ${pkg} 2>&1 || true`);
      shell(`settings put global ota_disable_automatic_update 0; settings delete global ${SYSUPDATES_OFF_KEY}`);
      console.log(`system updates are allowed again${off.length ? ` (${off.join(", ")} back on)` : ""}`);
      return;
    }
    const off = SYSTEM_UPDATERS.filter((pkg) => shell(`pm list packages ${pkg}`).split(/\n/).includes(`package:${pkg}`));
    for (const pkg of off) shell(`pm disable-user --user 0 ${pkg}`);
    shell(`settings put global ota_disable_automatic_update 1`);
    if (off.length) shell(`settings put global ${SYSUPDATES_OFF_KEY} ${off.join(",")}`);
    console.log(`automatic system updates are off${off.length ? `, and ${off.join(", ")} with them` : ""}`);
  },

  /** The guard (BoardGuard, app 1.43+) lets the box's own screens be for a while: to set it up by hand. */
  async pause(minutes = "30") {
    console.log(shell(`am broadcast -n ${APP_ID}/.GuardPause -a ${APP_ID}.GUARD_PAUSE --ei minutes ${Number(minutes) || 0}`).split(/\n/).pop());
  },

  /**
   * Commands for the box itself from the server, from anywhere (the app's BoxShell, 1.48+): on or off.
   * Turned on, the box asks on its screen whether to allow the board's key - answer "allow", with "always".
   * After that: node scripts/tv-box.mjs <screen> "<command>".
   */
  async remote(state = "on") {
    const on = state !== "off";
    console.log(shell(`am broadcast -n '${APP_ID}/.BoxShell$Switch' -a ${APP_ID}.BOX_SHELL --ez on ${on}`).split(/\n/).pop());
    console.log(on ? "commands from the server are on - allow the board's key on the box's screen if it asks" : "commands from the server are off");
  },

  async unkiosk() {
    for (const launcher of LAUNCHERS) {
      if (shell(`pm list packages ${launcher}`).includes(`package:${launcher}`)) shell(`pm enable --user 0 ${launcher}`);
    }
    shell(`cmd role remove-role-holder android.app.role.HOME ${APP_ID}`);
    // The apps kiosk switched off (lock), and only those.
    const off = (shell(`settings get global ${KIOSK_OFF_KEY}`) || "").split(",").filter((x) => x !== "null" && /^[\w.]+$/.test(x));
    for (const pkg of off) shell(`pm enable --user 0 ${pkg} 2>&1 || true`);
    shell(`settings delete global ${KIOSK_OFF_KEY}`);
    console.log(`the TV's own home screen is back${off.length ? `, and ${off.length} apps with it` : ""}`);
  },

  async setup() {
    await commands.autostart();
    await commands.updates();
    await commands.signage();
    console.log("this screen can now bring itself back on its own");
  },
};

/* ------------------------------------------------------------------- main */

const [command, ...args] = process.argv.slice(2);
if (!command || !commands[command]) {
  console.log(fs.readFileSync(new URL(import.meta.url), "utf8").match(/Usage[\s\S]*?\*\n \* Device/)[0].replace(/^ \* ?/gm, "").replace(/\n Device$/, ""));
  process.exit(command ? 1 : 0);
}
device = pickDevice();
try {
  await commands[command](...args);
} catch (error) {
  die(error.message);
}
