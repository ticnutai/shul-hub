import { allowedBoardPages } from "./alongside";
import { boardConfig } from "./boardConfig";
import { inlineVariableImages } from "./snapshotImages";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { App as CapApp } from "@capacitor/app";
import { useNow } from "@community/lib/realtime";
import { installUpdateNow, nativeAppInfo, updateText, useApkUpdate } from "./apkUpdate";
import { configForDevice, SLIDE_KIND_LABELS, type TvConfig } from "./config";
import { pageAt, pageLook } from "./partPages";
import { useDeviceClass } from "./useDeviceClass";
import { checkClock } from "./clock";
import { jerusalemWeekday } from "@community/lib/minyan-time";
import { lastKnownCommunity, OUTAGE_REASON_LABELS, remoteUnlock, remoteWear, type DeviceLink } from "./device";
import { ScreenMenu } from "./ScreenMenu";
import { BoardCommunityPicker } from "./BoardCommunityPicker";
import { remoteLooks } from "./remoteLooks";
import { remoteKitsNow, remoteWearChanges, type RemoteKit } from "./remoteKits";
import { loadSharedCatalog } from "./sharedCatalog";
import { findDesign, type SavedDesign } from "./designs";
import { TvBoard } from "./TvBoard";
import { PAGE_FADE_MS, pageImages } from "./pageImages";
import { applyRecordEdits } from "./records";
import { buildSlides, useBoardData, useDayZmanim } from "./useBoardData";
import { useDeviceLink, type TvCommand } from "./useDeviceLink";
import { demoNow, readAlertDemo, type AlertDemo } from "./alertDemo";
import { scheduleNightlyRefresh, setWatchdogReport, watchMainThread } from "./watchdog";
import { canReloadBoard, reloadBoard } from "./remoteBoard";
import { keepPicturesOnBox, picturesIn } from "./offlineStore";
import { framePictureUrl } from "./framePictures";
import { backdropUrl } from "./backdrops";
import { readOccasions } from "./occasions";
import { WebControls } from "./TvWebControls";
import { findClipped, measureTextBoost } from "./screenHealth";

/**
 * The board as it runs on the TV: owns rotation, pause, the remote, and the
 * link to the admin's control center.
 *
 * Remote control (the WebView receives the D-pad as ordinary key events):
 *   ◀ / ▶      next / previous slide (RTL: left is forward)
 *   OK         pause / resume
 *   ▲ / ▼      the menu: which synagogue, and which set this TV wears (kept on this TV)
 *   0          back to the board as the admin designed it
 *   1-9        jump to slide N
 *   Back/Menu  help card - Back is captured so the board cannot be exited by
 *              a stray press on a wall-mounted screen.
 */

const THEME_OVERRIDE_KEY = "shul-tv-theme-override";

function readOverride(): string | null {
  try {
    // A set's id (remoteLooks.ts), checked where it is used; an old theme's id simply matches none.
    return localStorage.getItem(THEME_OVERRIDE_KEY) || null;
  } catch {
    return null;
  }
}

function writeOverride(v: string | null) {
  try {
    if (v) localStorage.setItem(THEME_OVERRIDE_KEY, v);
    else localStorage.removeItem(THEME_OVERRIDE_KEY);
  } catch {
    /* no storage: the override just won't survive a restart */
  }
}

/**
 * The address a value of the board is loaded from: a frame or a ready
 * background named by its id ("frame:<id>", "backdrop:<id>") as the file it
 * is drawn from; anything else as it is.
 */
const pictureAddress = (value: string): string | null => backdropUrl(framePictureUrl(value));

/**
 * The ready-made designs an occasion wears by id only - found in the code
 * (BUILTIN_DESIGNS), not written in the board - whose pictures are therefore
 * in nothing the board was given. A design copied into the board is there already.
 */
function wornDesigns(config: TvConfig): SavedDesign[] {
  try {
    const ids = new Set(readOccasions(config).map((o) => o.design).filter((id): id is string => Boolean(id) && !config.designs.some((d) => d.id === id)));
    return [...ids].map((id) => findDesign(config, id)).filter((d): d is SavedDesign => Boolean(d));
  } catch {
    return [];
  }
}

/** Slide name for the remote's toast; the Shabbat screen is not a configurable slide. */
function slideLabel(slide: { kind: string; screen?: { name: string }; gallery?: { name: string } } | undefined): string {
  if (!slide) return "";
  // A composed screen was named by the gabbai, so say his name for it rather
  // than a kind: pressing the arrow should name the screen you land on.
  if (slide.kind === "composed") return slide.screen?.name ?? "";
  if (slide.kind === "gallery") return slide.gallery?.name || "מסך תמונות";
  if (slide.kind === "shabbat") return "שבת שלום";
  return (SLIDE_KIND_LABELS as Record<string, string>)[slide.kind] ?? "";
}

/** Hebrew names for the log, which the admin reads. */
/**
 * The board loads from the website, so new board code runs inside old apps.
 * An app installed before the App plugin was added answered every call with
 * '"App" plugin is not implemented on android' (seen on a box, 27.9). Ask
 * first; without it the board simply has no Back handling or foreground report.
 *
 * Asking for `Capacitor.Plugins.App` instead is tempting and wrong: that
 * entry is a proxy and exists even where nothing implements it, so the check
 * passes and every call then throws. Measured on the box on 28.9, where the
 * APK really does lack the plugin - Back does nothing there, and no board
 * code can change that. It needs a new APK, not a new bundle.
 */
const appPlugin = () => Capacitor.isNativePlatform() && Capacitor.isPluginAvailable("App");

const COMMAND_LABELS: Record<TvCommand["command"], string> = {
  pause: "עצירה",
  resume: "המשך",
  next: "שקופית הבאה",
  prev: "שקופית קודמת",
  goto: "מעבר לשקופית",
  reload: "טעינה מחדש",
  theme: "החלפת ערכה",
  snapshot: "צילום מסך",
  message: "הודעה על המסך",
  identify: "זיהוי מסך",
  update: "עדכון אפליקציה",
};

interface Notice {
  kind: "message" | "identify";
  text: string;
  until: number;
}

export interface TvAppProps {
  /**
   * "device" (default): the Android TV app - registers as a screen, pairs,
   * obeys admin commands.
   * "web": the same board opened in a browser by an admin (/admin/tv-board):
   * follows the saved design but is not a screen, and gets mouse/touch
   * controls instead of the remote-only interface.
   */
  mode?: "device" | "web";
  /** Web mode: show this design instead of the saved one (the editor's unsaved draft). */
  configOverride?: TvConfig | null;
  /** Web mode: where the "exit" button leads. */
  exitHref?: string;
}

export function TvApp({ mode = "device", configOverride = null, exitHref }: TvAppProps = {}) {
  const web = mode === "web";
  const rawData = useBoardData({ persist: true, live: true });
  // The editor's unsaved content edits (draft window only), shown as if saved.
  const data = useMemo(() => applyRecordEdits(rawData, configOverride?._records), [rawData, configOverride?._records]);
  const now = useNow(1000);
  const zmanim = useDayZmanim(now, data.settings);

  // Everything the heartbeat reports is read through this ref (filled below).
  const stateRef = useRef<Record<string, unknown>>({});
  const commandRef = useRef<(c: TvCommand, link: DeviceLink) => void>(() => {});
  const { status: device, link, config: adminConfig, configUpdatedAt } = useDeviceLink({
    getState: () => stateRef.current,
    onCommand: (c, l) => commandRef.current(c, l),
    device: !web,
  });

  // The board watches itself: anything that switches itself off - or any spin
  // no breaker caught - is said out loud in the admin's screen list, where a
  // screen that is quietly cooking itself would otherwise look perfectly fine.
  useEffect(() => {
    setWatchdogReport((level, kind, message, details) =>
      link.current?.log(level, kind, message, details),
    );
    const stop = watchMainThread({ reload: reloadBoard });
    // Only on the screen itself: an admin previewing in a browser at 03:30
    // should not have the page reload under them.
    const stopNightly = web ? () => {} : scheduleNightlyRefresh({ reload: reloadBoard, canReload: canReloadBoard });
    return () => {
      setWatchdogReport(null);
      stop();
      stopNightly();
    };
  }, [link, web]);

  // The set chosen from the remote is kept on the TV. In a browser it lasts
  // only for the visit, so an admin never keeps seeing a stale local look.
  const [themeOverride, setThemeOverride] = useState<string | null>(() => (web ? null : readOverride()));
  const baseConfig = configOverride ?? adminConfig;
  // When the admin changes the board's look (saved, or in the editor's
  // draft), it wins over whatever the remote chose.
  // The board's pictures - every page's, kit's and occasion's - kept on the box for a day with no internet (offlineStore.ts).
  useEffect(() => {
    if (web) return;
    // A frame or a background named by its id, and a ready design an occasion wears by its id, are kept as the files they are drawn from.
    const id = window.setTimeout(() => keepPicturesOnBox(picturesIn([baseConfig, wornDesigns(baseConfig), data.settings, data.announcements], pictureAddress)), 20_000);
    return () => window.clearTimeout(id);
  }, [web, baseConfig, data.settings, data.announcements]);

  const adminLook = `${baseConfig.theme}|${baseConfig.backgroundImage ?? ""}|${baseConfig.backgroundGradient ?? ""}|${JSON.stringify(baseConfig.frameStyle)}`;
  const lastAdminLook = useRef(adminLook);
  useEffect(() => {
    if (adminLook !== lastAdminLook.current) {
      lastAdminLook.current = adminLook;
      setThemeOverride(null);
      if (!web) writeOverride(null);
    }
  }, [adminLook, web]);

  // What kind of screen this is. The wall in the shul, a laptop and a phone
  // can each be given their own wording and layout; a board where nobody has
  // asked for that is the same board on all three (see devices.ts).
  const deviceClass = useDeviceClass(!web);

  // Slides change at most once a minute (expiring notices, the day rolling
  // over); rebuilding them on every clock tick only re-rendered the board.
  const minuteStamp = Math.floor(now.getTime() / 60_000);
  const minuteNow = useMemo(() => new Date(minuteStamp * 60_000), [minuteStamp]);

  // The same resolution the admin's picture of this screen uses (boardConfig.ts).
  const config = useMemo<TvConfig>(
    () => boardConfig(baseConfig, { deviceClass, lookOverride: themeOverride, now: minuteNow, settings: data.settings }),
    [baseConfig, themeOverride, deviceClass, minuteNow, data.settings],
  );
  const slides = useMemo(() => buildSlides(data, config, minuteNow, zmanim), [data, config, minuteNow, zmanim]);

  const [currentId, setCurrentId] = useState<string | null>(null);
  const [paused, setPaused] = useState(false);
  /** Bumped on every slide start; drives the background move (burn-in guard). */
  const [cycle, setCycle] = useState(0);
  const [toast, setToast] = useState<string | null>(null);
  const [help, setHelp] = useState(false);
  /** The remote's menu: which synagogue this screen shows, and the theme. */
  const [menuOpen, setMenuOpen] = useState(false);
  /** The synagogue's name pressed with a finger: every synagogue, to move to another (BoardCommunityPicker). */
  const [pickerOpen, setPickerOpen] = useState(false);
  useEffect(() => {
    if (web) return;
    // By where the press landed, not by what it landed on: the board's parts do not take the pointer.
    const onPress = (e: MouseEvent) => {
      const names = document.querySelectorAll('[data-content-binding="title"], .tv-title');
      for (const el of names) {
        const r = el.getBoundingClientRect();
        if (r.width && e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) {
          setPickerOpen(true);
          return;
        }
      }
    };
    document.addEventListener("click", onPress, true);
    return () => document.removeEventListener("click", onPress, true);
  }, [web]);
  /** For the native BACK listener, which is registered once and sees no state. */
  const menuOpenRef = useRef(false);
  menuOpenRef.current = menuOpen;
  /** Same reason: the key listener is registered once and would see a stale value. */
  const helpRef = useRef(false);
  helpRef.current = help;
  const [notice, setNotice] = useState<Notice | null>(null);
  /**
   * The reminder's simulation from the editor (alertDemo.ts): for a little
   * while the board's clock runs from a few minutes before a time of the day,
   * at the speed chosen, so its countdown goes as it will - the slides, the
   * heartbeat and everything else keep the real time.
   */
  const [demo, setDemo] = useState<AlertDemo | null>(null);
  const demoOn = Boolean(demo && now.getTime() < demo.until);
  const boardNow = demo && demoOn ? demoNow(demo, now.getTime()) : now;
  const boardZmanim = useDayZmanim(boardNow, data.settings);
  useEffect(() => {
    if (!demo) return;
    const id = window.setTimeout(() => setDemo(null), Math.max(0, demo.until - Date.now()));
    return () => window.clearTimeout(id);
  }, [demo]);

  const found = slides.findIndex((s) => s.id === currentId);
  const index = found >= 0 ? found : 0;
  const slide = slides[index];
  // The board as this slide wears it: an occasion's own screen in its design,
  // the ordinary screens in theirs (occasions.ts `designOn`).
  const occasionSlideId = slide?.id.startsWith("occasion:") ? slide.id : null;
  // A board of parts with pages: the page whose turn it is, read off the clock (partPages.ts).
  // While an occasion takes turns with some of the pages only (alongside.ts), only those.
  const allowedPages = useMemo(
    () => allowedBoardPages(slides.flatMap((s) => (s.kind === "occasion" ? [s.page] : []))),
    [slides],
  );
  const page = pageAt(config, now, allowedPages);
  const drawConfig = useMemo<TvConfig>(
    () =>
      occasionSlideId
        ? boardConfig(baseConfig, { deviceClass, lookOverride: themeOverride, now: minuteNow, settings: data.settings, slideId: occasionSlideId })
        : page > 0
          // The page's own look first, then this kind of screen's settings for it - one road, as the board's.
          ? boardConfig(pageLook(baseConfig, page), { deviceClass, lookOverride: themeOverride, now: minuteNow, settings: data.settings })
          : config,
    [occasionSlideId, config, page, baseConfig, deviceClass, themeOverride, minuteNow, data.settings],
  );

  // Rotation is one timeout per slide, not a ticking counter. A 250 ms state
  // tick re-rendered the whole board four times a second, which on the TV box
  // was a real share of the CPU for nothing but a progress bar.
  const startedAt = useRef(Date.now());
  const heldMs = useRef(0);
  const lastSlideId = useRef<string | undefined>(undefined);

  const live = useRef({ slides, index, paused });
  live.current = { slides, index, paused };

  const go = useCallback((delta: number) => {
    const { slides: s, index: i } = live.current;
    if (s.length === 0) return;
    heldMs.current = 0;
    setCurrentId(s[(i + delta + s.length) % s.length].id);
    setCycle((c) => c + 1);
  }, []);

  const goTo = useCallback((target: number | string) => {
    const s = live.current.slides;
    const n = typeof target === "number" ? target : s.findIndex((x) => x.id === target || x.kind === target);
    if (n < 0 || n >= s.length) return false;
    heldMs.current = 0;
    setCurrentId(s[n].id);
    setCycle((c) => c + 1);
    return true;
  }, []);

  const setPausedTo = useCallback((next: boolean) => {
    const wasPaused = live.current.paused;
    if (next === wasPaused) return;
    // Freeze the elapsed time now, so resuming continues rather than restarts.
    if (next) heldMs.current = Date.now() - startedAt.current;
    setPaused(next);
  }, []);


  const slideId = slide?.id;
  const slideSeconds = slide?.seconds ?? 20;
  const rotating = slides.length > 1;
  useEffect(() => {
    if (slideId !== lastSlideId.current) {
      // A different slide (advanced, or the old one vanished from the data).
      heldMs.current = 0;
      lastSlideId.current = slideId;
    }
    startedAt.current = Date.now() - heldMs.current;
    if (paused || !rotating) return;
    const id = window.setTimeout(() => go(1), Math.max(0, slideSeconds * 1000 - heldMs.current));
    return () => window.clearTimeout(id);
  }, [slideId, slideSeconds, paused, rotating, cycle, go]);

  const flash = useCallback((text: string) => setToast(text), []);
  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 2600);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!notice) return;
    const id = window.setTimeout(() => setNotice(null), Math.max(0, notice.until - Date.now()));
    return () => window.clearTimeout(id);
  }, [notice]);

  // The sets this screen can wear, each drawn on this screen's own board for its thumbnail.
  const looks = useMemo(() => remoteLooks(configForDevice(baseConfig, deviceClass)), [baseConfig, deviceClass]);
  const lookName = looks.find((l) => l.id === themeOverride)?.name ?? looks[0].name;
  const applyTheme = useCallback(
    (id: string | null) => {
      const known = id && looks.some((l) => l.id === id) ? id : null;
      setThemeOverride(known);
      if (!web) writeOverride(known);
      flash(`ערכה: ${looks.find((l) => l.id === known)?.name ?? looks[0].name}`);
    },
    [looks, flash, web],
  );

  /**
   * The kits the remote offers now (remoteKits.ts): the day's own on a day of
   * its own, the starred ones on an ordinary day. The shared catalogue is read
   * only when the menu is opened - it is large, and a board need not hold it.
   */
  const [catalog, setCatalog] = useState<SavedDesign[]>([]);
  useEffect(() => {
    if (!menuOpen || catalog.length) return;
    loadSharedCatalog().then((c) => setCatalog(c.designs)).catch(() => {});
  }, [menuOpen, catalog.length]);
  const occasionNow = useMemo(() => slides.find((s) => s.kind === "occasion")?.page.main.occasion ?? null, [slides]);
  const remoteNow = useMemo(() => remoteKitsNow(baseConfig, occasionNow, catalog), [baseConfig, occasionNow, catalog]);
  const wearFromRemote = useCallback(
    async (kit: RemoteKit, pin: string) => {
      await remoteWear(pin, remoteWearChanges(baseConfig, occasionNow, kit.design));
      // The kit is the board's now, on every screen: no look of this screen's own over it.
      setThemeOverride(null);
      if (!web) writeOverride(null);
    },
    [baseConfig, occasionNow, web],
  );

  const cycleTheme = useCallback(
    (delta: number) => {
      const at = Math.max(0, looks.findIndex((l) => l.id === themeOverride));
      applyTheme(looks[(at + delta + looks.length) % looks.length].id);
    },
    [looks, themeOverride, applyTheme],
  );

  /**
   * The Shabbat screen going up and coming down, written to the log.
   *
   * It takes the whole board, and a gabbai who finds it up on a Tuesday has
   * no way to ask the board why. This says so at the moment it happens, with
   * what the board believed at the time: its own clock, the day it worked
   * out, and whether it was running on its stored copy of the data. If it
   * ever comes up wrongly again, the answer will be in the log instead of
   * in an afternoon of guessing.
   */
  // The card on the whole board, or on the occasion's own screen beside other blocks.
  const occasionUp =
    slide?.kind === "occasion" ? slide : slide?.kind === "composed" ? slide.parts.find((p) => p.slide?.kind === "occasion")?.slide : undefined;
  const shabbatUp =
    occasionUp?.kind === "occasion" &&
    (occasionUp.page.main.occasion.id === "shabbat" || occasionUp.page.with.some((w) => w.occasion.id === "shabbat"));
  const wasShabbatUp = useRef(shabbatUp);
  useEffect(() => {
    if (shabbatUp === wasShabbatUp.current) return;
    wasShabbatUp.current = shabbatUp;
    const clock = checkClock(new Date());
    link.current?.log(
      "info",
      "shabbat",
      shabbatUp ? "מסך שבת עלה" : "מסך שבת ירד",
      {
        deviceTime: new Date().toString(),
        weekday: jerusalemWeekday(new Date()),
        clockTrusted: clock.trusted,
        clockReason: clock.reason,
        dataIsStale: data.stale,
      },
    );
  }, [shabbatUp, data.stale, link]);

  // ------------------------------------------ what the wall really shows --
  // How much larger than laid out the box draws text (1 = as laid out), and
  // what on this screen is cut off. See screenHealth.ts: the preview cannot
  // show either, and a gabbai should not have to photograph the wall.
  const [textBoost, setTextBoost] = useState<number | null>(null);
  const [clippedNow, setClippedNow] = useState<string[]>([]);
  // Read every few minutes: the app's own update state changes by itself.
  const [appInfo, setAppInfo] = useState(() => nativeAppInfo());
  useEffect(() => {
    const id = window.setInterval(() => setAppInfo(nativeAppInfo()), 5 * 60_000);
    return () => window.clearInterval(id);
  }, []);
  useEffect(() => {
    const measure = () => {
      const boost = measureTextBoost();
      setTextBoost(boost);
      // Android's text zoom cannot be switched off from a page (the app does
      // it, from the next APK - MainActivity). What a page can do is ask for
      // every size that much smaller: measured ×1.3 at אהל אברהם, where it
      // pushed the zmanim out of their panel. The probe is a fixed 100px, so
      // compensating does not change what is measured next time.
      const root = document.documentElement;
      if (boost && boost > 0.5 && boost < 2 && Math.abs(boost - 1) >= 0.03)
        root.style.setProperty("--tv-text-boost", String(boost));
      else root.style.removeProperty("--tv-text-boost");
    };
    measure();
    void document.fonts?.ready.then(measure);
  }, []);
  const clipReported = useRef(new Set<string>());
  useEffect(() => {
    // After the slide has laid itself out and its lists have fitted.
    const id = window.setTimeout(() => {
      const frame = document.querySelector(".tv-frame");
      if (!frame) return;
      const clipped = findClipped(frame);
      setClippedNow(clipped.map((c) => c.what));
      const day = new Date().toDateString();
      for (const c of clipped) {
        // Once a day per screen and panel: the log is for noticing, not counting.
        const key = `${day}|${slideId}|${c.what}`;
        if (clipReported.current.has(key)) continue;
        clipReported.current.add(key);
        link.current?.log(
          "warn",
          "clipped",
          `"${c.what}" לא נכנס במסך - ${c.hidden} פיקסלים מוסתרים${c.lastLine ? `, עד "${c.lastLine}"` : ""}`,
          { slide: slideId, hidden: c.hidden, textBoost, screen: `${innerWidth}x${innerHeight}@${devicePixelRatio}` },
        );
      }
    }, 2500);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per slide shown
  }, [slideId, cycle]);

  // ------------------------------------------------ state for the admin --
  stateRef.current = {
    // The app itself (not the board): its version, and whether it updates
    // itself silently. Null in a browser or on an app older than 1.37.
    app: appInfo
      ? { version: appInfo.versionName, code: appInfo.versionCode, silent: Boolean(appInfo.silent), canInstall: appInfo.canInstall, ready: appInfo.readyName || null, error: appInfo.lastError || null, result: appInfo.lastResult || null }
      : null,
    textBoost,
    clipped: clippedNow,
    slideId: slide?.id ?? null,
    slideKind: slide?.kind ?? null,
    slideIndex: index,
    slideCount: slides.length,
    slideSeconds,
    slideStartedAt: paused ? null : startedAt.current,
    elapsedMs: paused ? heldMs.current : Date.now() - startedAt.current,
    slideIds: slides.map((s) => s.id),
    paused,
    theme: config.theme,
    themeOverride,
    cycle,
    configUpdatedAt,
    realtime: data.sync.status,
    stale: data.stale,
    version: __APP_VERSION__,
    uptimeSec: Math.round(performance.now() / 1000),
    screen: `${innerWidth}x${innerHeight}@${devicePixelRatio}`,
  };

  // Push state immediately when what the admin mirrors changes.
  useEffect(() => {
    link.current?.reportNow();
  }, [slideId, paused, config.theme, cycle, link]);

  // ------------------------------------------------------ admin commands --
  commandRef.current = (cmd, l) => {
    const p = cmd.payload ?? {};
    switch (cmd.command) {
      case "pause":
        setPausedTo(true);
        break;
      case "resume":
        setPausedTo(false);
        break;
      case "next":
        go(1);
        break;
      case "prev":
        go(-1);
        break;
      case "goto": {
        const moved = goTo(typeof p.index === "number" ? p.index : String(p.slideId ?? p.kind ?? ""));
        // "Stay on it": the page waits on the screen until the panel says to go on.
        if (moved) setPausedTo(Boolean(p.hold));
        if (!moved) l.log("warn", "command", `לא נמצאה שקופית למעבר: ${String(p.slideId ?? p.index ?? "")}`, { payload: p });
        break;
      }
      case "theme": {
        // A set's id from the admin's "connected screens" (the command kept its old name).
        applyTheme(typeof p.theme === "string" ? p.theme : null);
        break;
      }
      case "message": {
        // The reminder's example rides on a message, whose text an older app shows instead.
        const example = readAlertDemo(p);
        if (example) {
          setDemo(example);
          setNotice(null);
          break;
        }
        setNotice({
          kind: "message",
          text: String(p.text ?? "").slice(0, 400),
          until: Date.now() + Math.min(600, Math.max(5, Number(p.seconds) || 30)) * 1000,
        });
        break;
      }
      case "identify":
        setNotice({ kind: "identify", text: device?.name || "מסך", until: Date.now() + 12_000 });
        break;
      case "snapshot":
        void captureSnapshot(l);
        break;
      case "reload":
        l.log("info", "command", "טעינה מחדש לפי בקשת המנהל");
        window.setTimeout(reloadBoard, 500);
        return;
      case "update":
        // The app checks, fetches and installs itself now (AutoUpdate, 1.38+).
        l.log(
          "info",
          "update",
          installUpdateNow()
            ? "עדכון אפליקציה עכשיו לפי בקשת המנהל - המסך ייעלם לכמה שניות ויחזור"
            : "עדכון עכשיו לא נתמך במסך הזה (אפליקציה ישנה או אנדרואיד לפני 12) - העדכון יוצע בלחיצת OK",
        );
        break;
    }
    l.log("info", "command", `פקודה מהמנהל: ${COMMAND_LABELS[cmd.command] ?? cmd.command}`, { command: cmd.command, payload: p });
    l.reportNow();
  };

  // ------------------------------------------------------ app updates --
  // A newer board app on the website downloads by itself; OK on the remote installs it.
  const update = useApkUpdate((msg) => link.current?.log("info", "update", msg));
  const updateRef = useRef(update);
  updateRef.current = update;

  // ---------------------------------------------------------------- keys --
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // In a browser the control bar has real buttons and a link: Enter /
      // Space on them must press them, not pause the board.
      // Arrows and the other shortcuts keep working with a button focused.
      if ((e.key === "Enter" || e.key === " ") && e.target instanceof Element && e.target.closest("button, a, input, textarea, select"))
        return;
      const { slides: s, index: i, paused: p } = live.current;
      // An update is waiting: OK installs it instead of pausing the board.
      const u = updateRef.current;
      if ((e.key === "Enter" || e.key === " ") && (u.state.phase === "ready" || u.state.phase === "permission" || u.state.phase === "allow")) {
        e.preventDefault();
        void u.install();
        return;
      }
      switch (e.key) {
        case "ArrowLeft":
          go(1);
          flash(slideLabel(s[(i + 1) % s.length]));
          break;
        case "ArrowRight":
          go(-1);
          flash(slideLabel(s[(i - 1 + s.length) % s.length]));
          break;
        case "Enter":
        case " ":
          // The board shows the pause / resume icon itself, for 3 seconds.
          setPausedTo(!p);
          break;
        case "ArrowUp":
        case "ArrowDown":
          // Up and Down used to cycle the theme, which nobody could discover
          // and which the menu now offers by name. They open the menu, where
          // the synagogue this screen shows can also be chosen.
          setMenuOpen(true);
          break;
        case "0":
          applyTheme(null);
          break;
        case "GoBack": {
          /**
           * Back, now that the APK hands it to the page.
           *
           * It used to be answered by a Capacitor listener that was never
           * registered - the plugin is not available on the origin the board
           * is served from - so Back did nothing at all. The app now offers
           * the press here and carries out its own behaviour only if nothing
           * on the page wanted it, which is what `preventDefault` says.
           *
           * The guard the old listener was meant to provide is restored: one
           * press asks, a second within three seconds is let through and the
           * app closes. A stray press must not drop the congregation onto
           * the TV's home screen.
           */
          if (helpRef.current) {
            setHelp(false);
            exitArmed.current = 0;
            break;
          }
          if (Date.now() < exitArmed.current) return; // let the app close
          exitArmed.current = Date.now() + 3000;
          flash("לחצו שוב על ׳חזור׳ ליציאה · לעזרה: כפתור התפריט");
          break;
        }
        case "Escape":
        case "ContextMenu":
        case "m":
          setHelp((h) => !h);
          break;
        default:
          if (/^[1-9]$/.test(e.key)) goTo(Number(e.key) - 1);
          else return;
      }
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, goTo, setPausedTo, cycleTheme, applyTheme, flash]);

  // Another app opened on the TV (YouTube, input switch...) or back to the
  // board: recorded so the disconnect report gives the real reason.
  useEffect(() => {
    if (web || !appPlugin()) return;
    const handle = CapApp.addListener("appStateChange", ({ isActive }) => link.current?.setForeground(isActive));
    handle.catch(() => undefined);
    return () => {
      void handle.then((h) => h.remove()).catch(() => undefined);
    };
  }, [web, link]);

  /**
   * Android Back. The board is signage, so a stray press must not drop the
   * congregation onto the TV home screen - but it must still be possible to
   * leave for another app. So: Back closes the help card if it is open,
   * otherwise the first press asks and the second one (within 3 s) exits.
   */
  const exitArmed = useRef(0);
  useEffect(() => {
    if (!appPlugin()) return;
    const handle = CapApp.addListener("backButton", () => {
      // The menu first. Android takes BACK natively and never lets it reach
      // the page, so a menu that listens for a key can be opened from the
      // remote and not closed by it - measured on the box, where BACK
      // produced no keydown at all.
      if (menuOpenRef.current) {
        setMenuOpen(false);
        exitArmed.current = 0;
        return;
      }
      setHelp((open) => {
        if (open) {
          exitArmed.current = 0;
          return false;
        }
        if (Date.now() < exitArmed.current) void CapApp.exitApp().catch(() => undefined);
        else {
          exitArmed.current = Date.now() + 3000;
          flash("לחצו שוב על ׳חזור׳ ליציאה · לעזרה: כפתור התפריט");
        }
        return false;
      });
    });
    handle.catch(() => undefined);
    return () => {
      void handle.then((h) => h.remove()).catch(() => undefined);
    };
  }, [flash]);

  // Re-evaluated on the once-a-second clock render; the bar steps with it.
  const elapsedMs = paused ? heldMs.current : now.getTime() - startedAt.current;
  const progress = slideSeconds > 0 ? elapsedMs / (slideSeconds * 1000) : 0;

  // The footer reflects the heartbeat as well as the realtime socket. In a
  // simulated server outage the socket stayed up while every request failed,
  // and the board kept saying "מעודכן" for three minutes.
  const deviceOffline = device?.online === false;
  // The example shows the reminders as the editor has them, unsaved changes too.
  const shownConfig = useMemo<TvConfig>(() => (demo && demoOn ? { ...drawConfig, alerts: demo.alerts } : drawConfig), [drawConfig, demo, demoOn]);
  /**
   * Two pages, one over the other, while the board turns to a page with other
   * pictures: the one up now stays in front until the next one - drawn behind
   * it - has its pictures painted, then fades away over it (pageImages.ts).
   */
  const target = { config: shownConfig, index, cycle };
  /**
   * Coming up, the screen stays dark until it has its synagogue's settings
   * and data - from the copy on the box or from the server - and the first
   * page's pictures are painted. It used to show what it had at each moment:
   * the default board (before it knew its synagogue), then the general
   * Chanukah card on that default board, and only then the board's own
   * Chanukah page - three screens in fifteen seconds at אפי קפיטל, 6.12.2026.
   * A screen with no synagogue (being paired) is ready at once; one that has
   * neither copy nor network shows what it has after 25 seconds.
   */
  const [bootWaited, setBootWaited] = useState(false);
  useEffect(() => {
    const id = window.setTimeout(() => setBootWaited(true), 25_000);
    return () => window.clearTimeout(id);
  }, []);
  const ready = web || bootWaited || !lastKnownCommunity() || (configUpdatedAt !== null && data.anyLoaded);
  // Ready from the first moment (settings already in hand): the board at once.
  const [turn, setTurn] = useState<{ front: Turn; leaving: Turn | null }>(() => ({ front: { ...target, key: 0, ...(ready ? {} : { blank: true }) }, leaving: null }));
  const samePictures = !turn.front.blank && pageImages(shownConfig) === pageImages(turn.front.config);
  const front: Turn = samePictures ? { ...target, key: turn.front.key } : turn.front;
  const next: Turn | null = samePictures || !ready ? null : { ...target, key: turn.front.key + 1 };
  const nextRef = useRef<HTMLDivElement | null>(null);
  const latest = useRef({ front, next });
  latest.current = { front, next };
  const nextKey = next?.key ?? null;
  useEffect(() => {
    if (nextKey === null) return;
    let on = true;
    const imgs = [...(nextRef.current?.querySelectorAll("img") ?? [])];
    const painted = Promise.all(imgs.map((i) => (typeof i.decode === "function" ? i.decode().catch(() => undefined) : undefined)));
    // Coming up, the dark screen can wait longer for the first page's pictures than a turn of pages can.
    const late = new Promise((done) => window.setTimeout(done, latest.current.front.blank ? 12_000 : 4000));
    void Promise.race([painted, late]).then(() =>
      // One frame more, so what was decoded is on the screen before the page in front goes.
      requestAnimationFrame(() => {
        const now = latest.current;
        if (on && now.next?.key === nextKey) setTurn({ front: now.next, leaving: now.front });
      }),
    );
    return () => {
      on = false;
    };
  }, [nextKey]);
  const leavingKey = turn.leaving?.key ?? null;
  useEffect(() => {
    if (leavingKey === null) return;
    const id = window.setTimeout(() => setTurn((t) => (t.leaving?.key === leavingKey ? { ...t, leaving: null } : t)), PAGE_FADE_MS + 100);
    return () => window.clearTimeout(id);
  }, [leavingKey]);
  const boardData = useMemo(
    () => (deviceOffline && data.sync.status === "live" ? { ...data, sync: { ...data.sync, status: "offline" as const } } : data),
    [data, deviceOffline],
  );

  const overlay = (
        <>
          {/* Shabbat and the festivals are screens in the list now (occasions.ts), drawn by TvBoard. */}
          <ScreenMenu
            open={menuOpen}
            onClose={() => setMenuOpen(false)}
            currentCommunity={lastKnownCommunity()?.id ?? null}
            canSwitch={!web}
            kits={remoteNow.kits}
            currentKit={remoteNow.current}
            dayName={remoteNow.occasion ? remoteNow.occasion.title ?? remoteNow.occasion.name : null}
            board={baseConfig}
            onWear={wearFromRemote}
            unlock={web ? undefined : remoteUnlock}
            // Unpaired as the server says it (a pairing code given) - not the moments before the first answer, or offline.
            unpaired={!web && device && !device.approved && device.pairingCode ? device.pairingCode : null}
          />
          <BoardCommunityPicker
            open={pickerOpen}
            onClose={() => setPickerOpen(false)}
            current={lastKnownCommunity()?.id ?? null}
            paired={Boolean(device?.approved)}
          />
          {toast && <div className="tv-toast">{toast}</div>}
          {demoOn && <div className="tv-demo-tag">דוגמת תזכורת · לא אמיתית</div>}
          {updateText(update.state) && <div className="tv-update-line">{updateText(update.state)}</div>}

          {device && !device.approved && device.pairingCode && (
            // Pressed with a finger (a phone): the list of synagogues, to show one without pairing (BoardCommunityPicker).
            <div className="tv-pairing" onClick={() => setPickerOpen(true)} style={{ pointerEvents: "auto", cursor: "pointer" }}>
              <span className="tv-pairing-label">קוד צימוד</span>
              <span className="tv-pairing-code">
                {device.pairingCode.slice(0, 3)} {device.pairingCode.slice(3)}
              </span>
              <span className="tv-pairing-hint">אצל הגבאי: תצוגות ← מסכים מחוברים ← צימוד מסך חדש</span>
              <span className="tv-pairing-hint">בטלפון: לחיצה כאן או על שם בית הכנסת - לבחירת בית כנסת</span>
            </div>
          )}

          {notice && (
            <div className="tv-alert-backdrop">
              <div className={`tv-notice is-${notice.kind}`}>
                {notice.kind === "identify" ? (
                  <>
                    <div className="tv-notice-kicker">זיהוי מסך</div>
                    <div className="tv-notice-title">{notice.text}</div>
                  </>
                ) : (
                  <div className="tv-notice-text">{notice.text}</div>
                )}
              </div>
            </div>
          )}

          {web && (
            <WebControls
              paused={paused}
              themeName={lookName}
              exitHref={exitHref}
              onPrev={() => go(-1)}
              onNext={() => go(1)}
              onPause={() => setPausedTo(!paused)}
              onTheme={() => cycleTheme(1)}
              onHelp={() => setHelp((h) => !h)}
            />
          )}

          {help && (
            <div className="tv-help" onClick={() => setHelp(false)}>
              <div className="tv-help-card">
                <h2>{web ? "קיצורי מקלדת" : "שליטה בשלט"}</h2>
                <dl>
                  <dt>◀ ▶</dt>
                  <dd>שקופית הבאה / הקודמת</dd>
                  <dt>{web ? "רווח" : "OK"}</dt>
                  <dd>עצירה / המשך</dd>
                  <dt>▲ ▼</dt>
                  <dd>תפריט: בית הכנסת והערכה של המסך</dd>
                  <dt>0</dt>
                  <dd>חזרה לעיצוב של הלוח</dd>
                  <dt>1–9</dt>
                  <dd>מעבר ישיר לשקופית</dd>
                  <dt>{web ? "Esc" : "תפריט"}</dt>
                  <dd>פתיחה וסגירה של החלון הזה</dd>
                  {!web && (
                    <>
                      <dt>חזור</dt>
                      <dd>לחיצה כפולה: יציאה מהלוח לאפליקציות אחרות</dd>
                    </>
                  )}
                </dl>
                <p className="tv-help-foot">
                  {web ? (
                    "תצוגה בדפדפן (לא נספרת כמסך)"
                  ) : (
                    <>
                      {device?.name ? `${device.name} · ` : ""}
                      {device?.approved ? "מצומד" : "לא מצומד"} ·{" "}
                      {device?.online ? "מחובר" : device?.outageReason ? OUTAGE_REASON_LABELS[device.outageReason] : "מתחבר…"}
                    </>
                  )}
                  <br />
                  ערכה: {lookName}
                  {themeOverride ? " (נבחרה בשלט)" : ""} · גרסה {__APP_VERSION__}
                </p>
              </div>
            </div>
          )}
        </>
  );

  const pages: [Turn, "leaving" | "front" | "next"][] = [
    ...(turn.leaving ? [[turn.leaving, "leaving"] as [Turn, "leaving"]] : []),
    [front, "front"],
    ...(next ? [[next, "next"] as [Turn, "next"]] : []),
  ];
  return (
    <div className="tv-pages">
      {pages.map(([t, role]) => (
        <div key={t.key} ref={role === "next" ? nextRef : undefined} className={`tv-page is-${role}`} aria-hidden={role === "front" ? undefined : true}>
          {t.blank ? (
            <div className="tv-boot" data-testid="tv-boot">
              {role === "front" ? overlay : null}
            </div>
          ) : (
          <TvBoard
            data={boardData}
            config={t.config}
            now={boardNow}
            zmanim={boardZmanim}
            slides={slides}
            index={Math.min(t.index, Math.max(0, slides.length - 1))}
            cycle={t.cycle}
            progress={progress}
            paused={paused}
            overlay={role === "front" ? overlay : null}
          />
          )}
        </div>
      ))}
    </div>
  );
}

/** A page of the board as it is drawn: its look, its slide, its turn of the rotation. */
interface Turn {
  config: TvConfig;
  index: number;
  cycle: number;
  key: number;
  /** The dark screen of coming up, before the board is ready to be shown. */
  blank?: boolean;
}

/**
 * Renders the board to a JPEG and uploads it. Loaded on demand: html-to-image
 * is only needed when the admin asks for a picture.
 */
async function captureSnapshot(link: DeviceLink) {
  const node = document.querySelector<HTMLElement>(".tv-frame");
  if (!node) return;
  const root = node.querySelector<HTMLElement>(".tv-root");
  const restore = root ? await inlineVariableImages(root) : () => {};
  try {
    const { toJpeg } = await import("html-to-image");
    // Full screen resolution (1920x1080 on a DPR-2 box), so the admin sees
    // what the room sees. The server accepts up to 900 KB of data URL; a busy
    // slide at 0.85 is ~300-500 KB, and a lighter retry covers the rare
    // photo-heavy one.
    const pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    let image = await toJpeg(node, { quality: 0.85, pixelRatio, cacheBust: false });
    if (image.length > 880_000) image = await toJpeg(node, { quality: 0.6, pixelRatio, cacheBust: false });
    await link.putSnapshot(image);
    link.log("info", "snapshot", "צילום מסך נשלח", { bytes: image.length });
  } catch (error) {
    link.log("error", "snapshot", `צילום מסך נכשל: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    restore();
  }
}
