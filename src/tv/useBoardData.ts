import {
  minyanSubcategories,
  useAnnouncements,
  useMinyanCategories,
  useMinyanim,
  useMinyanOverrides,
  useSettings,
  useShiurim,
  type Announcement,
  type Minyan,
  type MinyanCategory,
  type MinyanOverrideRow,
  type MinyanSubcategory,
  type Settings,
  type Shiur,
} from "@community/lib/data";
import { allowedBoardPages } from "./alongside";
import { useMemo } from "react";
import { dayTypeFor, jerusalemDateKey, jerusalemWeekday, minyanNow, overridesFor, resolveCategoryDay, resolveDay, zmanimFor, type ResolvedMinyan } from "@community/lib/minyan-time";
import { planWeek } from "@community/lib/week-schedule";
import { formatTime, type Zmanim } from "@community/lib/zmanim";
import { holyWindow, todaysCategories } from "@community/lib/specialDays";
import { useRealtimeSync, type RealtimeSyncState } from "@community/lib/realtime";
import { isCustomBlock, type BlockArea, type BlockId, type CustomBox, type PrayerDays, type Screen, type ScreenRow, type TvConfig } from "./config";
import { arrange } from "./grid";
import { dayScreen, readScreens } from "./screens";
import { useOfflineSnapshot } from "./useOfflineSnapshot";
import { checkClock } from "./clock";
import { shabbatNow } from "./shabbat";
import { CARD_BLOCK, emptyPicturesPage, occasionPagesNow, pageDisplay, SHABBAT_ID, type OccasionPage } from "./occasions";
import type { DaySchedule } from "./OccasionCard";
import { shiurOn } from "@community/lib/shiurDays";
import { galleryHoldSeconds, type Gallery } from "./galleries";

/**
 * Data for the board, plus the rules that turn it into slides. Shared by the
 * TV app and the admin preview, so what the admin sees is computed by exactly
 * the same code as what hangs on the wall.
 */

export interface BoardData {
  settings: Settings | null;
  minyanim: Minyan[] | null;
  categories: MinyanCategory[] | null;
  announcements: Announcement[] | null;
  shiurim: Shiur[] | null;
  /** One-day exceptions to the timetable. Empty on almost every day. */
  overrides: MinyanOverrideRow[] | null;
  /** Some of the data came from the on-device copy, not from the server. */
  stale: boolean;
  anyLoaded: boolean;
  sync: RealtimeSyncState;
}

export function useBoardData({ persist, live }: { persist: boolean; live: boolean }): BoardData {
  // The admin site already refreshes through its own screens; only the TV
  // needs its own socket.
  const sync = useRealtimeSync(
    live ? ["settings", "minyanim", "minyan_categories", "announcements", "shiurim", "minyan_overrides"] : [],
  );
  const settings = useOfflineSnapshot("settings", useSettings().data, persist);
  const minyanim = useOfflineSnapshot("minyanim", useMinyanim().data, persist);
  const categories = useOfflineSnapshot("minyan_categories", useMinyanCategories().data, persist);
  const announcements = useOfflineSnapshot("announcements", useAnnouncements().data, persist);
  const shiurim = useOfflineSnapshot("shiurim", useShiurim().data, persist);
  // Kept on the device like everything else: a screen that loses the network
  // on the morning mincha was moved must still move it.
  const overrides = useOfflineSnapshot("minyan_overrides", useMinyanOverrides().data, persist);

  const parts = [settings, minyanim, categories, announcements, shiurim, overrides];
  const stale = parts.some((p) => p.isStale);
  const anyLoaded = parts.some((p) => p.data !== null);
  const syncStatus = live ? sync.status : "live";
  const lastSyncedAt = live ? sync.lastSyncedAt : null;
  // One stable object until something actually changes. A fresh object on
  // every render (the TV re-renders each second for the clock) defeated the
  // once-a-minute slide cache and re-drew the whole slide every second.
  return useMemo(
    () => ({
      settings: settings.data ?? null,
      minyanim: minyanim.data,
      categories: categories.data,
      announcements: announcements.data,
      shiurim: shiurim.data,
      overrides: overrides.data,
      stale,
      anyLoaded,
      sync: { status: syncStatus, lastSyncedAt },
    }),
    [settings.data, minyanim.data, categories.data, announcements.data, shiurim.data, overrides.data, stale, anyLoaded, syncStatus, lastSyncedAt],
  );
}

/* ----------------------------------------------------------------- slides */

interface SlideBase {
  /** Stable across data refreshes, so rotation keeps its place. */
  id: string;
  seconds: number;
  layout: string;
}

export type BoardSlide =
  | (SlideBase & {
      kind: "prayer";
      title: string;
      rows: ResolvedMinyan[];
      subcategories: MinyanSubcategory[];
      page?: number;
      pages?: number;
      /**
       * false for another day of the week (tv_config.prayerDays): its minyanim
       * are neither "הבא" nor over. Absent means today, as every prayer slide
       * was before the week could be shown.
       */
      isToday?: boolean;
      /**
       * The coming day's, on its evening: Shabbat morning's prayers on the board from candle lighting on Friday
       * (withOccasions). Neither over nor "הבא" before tonight's own.
       */
      tomorrow?: boolean;
    })
  | (SlideBase & { kind: "learning"; /** The state's four days among "בימים הקרובים" (tv_config.eventNationalAuto). */ national?: boolean })
  | (SlideBase & { kind: "announcements"; items: Announcement[]; page: number; pages: number })
  | (SlideBase & { kind: "shiurim"; items: Shiur[] })
  | (SlideBase & { kind: "slideshow"; images: TvConfig["slideshow"]["images"]; secondsPerImage: number })
  /** A screen of pictures (galleries.ts), drawn over the whole board by TvBoard (GalleryStage). */
  | (SlideBase & { kind: "gallery"; gallery: Gallery })
  /**
   * An occasion's card (occasions.ts), drawn over the whole board by TvBoard.
   * Everything it draws is worked out here, so the view needs no data of its own.
   */
  | (SlideBase & {
      kind: "occasion";
      page: OccasionPage;
      settings: Settings | null;
      endMinutes: number;
      schedules: DaySchedule[];
      /**
       * When it holds the board: the day's prayers, shiurim and notices it put aside,
       * for the parts of a kit it wears (elementContent). Without them a kit on
       * such a screen said "לא הוגדרו תפילות להיום" all through Chanukah.
       */
      content?: BoardSlide[];
    })
  /**
   * A screen the gabbai built in the composer: several blocks at once.
   *
   * It is a slide like any other on purpose. The rotation, the arrows on the
   * remote, the watchdog and what the admin sees all work on the list of
   * slides, so making a screen one of them means none of that has to learn
   * anything new - and it is also honest about the model, where a screen is
   * simply the unit the board turns over.
   */
  | (SlideBase & { kind: "composed"; screen: Screen; parts: ComposedPart[] });

/**
 * One block on a composed screen.
 *
 * `slide` is the content built by buildSlides, reused rather than rebuilt:
 * the rules for which minyanim show today, which notices have not expired
 * and how announcements page are hard-won and live in one place. A block with
 * no slide of its own (the zmanim, which are a panel in every layout and
 * appear in nobody's slide list) is drawn by the composed view directly.
 */
export interface ComposedPart {
  block: BlockId;
  area?: BlockArea;
  slide?: BoardSlide;
  /** A box added by hand: what it says (config.customBoxes). */
  custom?: CustomBox;
}

const ANNOUNCEMENTS_PER_PAGE = 4;

/**
 * A day's minyanim over as many screens as it takes.
 *
 * A shul with eleven ma'ariv minyanim, six shacharis and five mincha does not
 * fit on one screen, and photographed off the wall at אהל אברהם it did not
 * try to: the list simply ran off the bottom. Shrinking the type is the wrong
 * answer for a board read from the back of a hall - it is the one thing that
 * must not get smaller - so it takes another screen instead.
 *
 * The break is at a change of prayer, not at a row count, because that is
 * where a person would put it: shacharis stays with shacharis. A single
 * prayer with more minyanim than a screen holds is split anyway - there is
 * nothing else to do with it - but that is the only time a group is broken.
 */
export function splitPrayerRows(rows: ResolvedMinyan[], perScreen: number): ResolvedMinyan[][] {
  if (rows.length <= perScreen) return [rows];

  // Runs of the same prayer, in the order the board shows them.
  const groups: ResolvedMinyan[][] = [];
  for (const row of rows) {
    const last = groups[groups.length - 1];
    if (last && last[0].minyan.prayer === row.minyan.prayer) last.push(row);
    else groups.push([row]);
  }

  const pages: ResolvedMinyan[][] = [];
  let page: ResolvedMinyan[] = [];
  for (const group of groups) {
    // A group too big for a screen on its own has to be cut; anything else
    // moves to the next screen whole.
    if (group.length > perScreen) {
      if (page.length) { pages.push(page); page = []; }
      for (let i = 0; i < group.length; i += perScreen) pages.push(group.slice(i, i + perScreen));
      continue;
    }
    if (page.length + group.length > perScreen) { pages.push(page); page = []; }
    page = page.concat(group);
  }
  if (page.length) pages.push(page);
  return pages;
}

/**
 * The prayer schedules to show today, mirroring the website's category rules:
 * the category for today's day type, plus every visible category that is not
 * tied to a day type (e.g. סליחות). The board previously filtered minyanim by
 * `day_type` only, so a category like סליחות - whose minyanim are stored as
 * `custom` - never appeared on the wall at all.
 */
export function prayerSchedules(data: BoardData, now: Date, zmanim: Zmanim, hidden: Set<string>, days: PrayerDays = "today") {
  const dayType = dayTypeFor(now);
  // Hidden from the board by the admin (the website still lists them).
  const minyanim = (data.minyanim ?? []).filter((m) => !hidden.has(`minyan:${m.id}`));
  // Today's exceptions, if the gabbai wrote any. Almost always empty, in
  // which case every line below resolves exactly as it did before.
  const today = overridesFor(data.overrides, now);

  if (!data.categories || data.categories.length === 0) {
    return [{ id: dayType, title: "", rows: resolveDay(minyanim, dayType, zmanim, today, now), subcategories: [] as MinyanSubcategory[], isToday: true }];
  }

  // The whole week (tv_config.prayerDays): every day tab for the next date it
  // stands for, in the order planWeek gives the website too - today's own
  // exceptions on today's tab only, each other day with its own date's zmanim.
  if (days !== "today") {
    const shown = data.categories.filter((c) => !hidden.has(`cat:${c.id}`));
    return planWeek(shown, now, days === "week_fixed" ? "fixed" : "today_first").map(({ category: c, date, isToday }) => ({
      id: c.id,
      isToday,
      title: isToday ? `${c.name} · היום` : c.name,
      subcategories: minyanSubcategories(c),
      rows: resolveCategoryDay(minyanim, c, date, isToday ? zmanim : zmanimFor(date, data.settings), isToday ? today : undefined),
    }));
  }

  // Today's tabs: a special day's own timetable (יום כיפור, צום גדליה) in place
  // of the ordinary one when the gabbai made one, else ימות החול / יום שישי /
  // שבת; tabs he made himself either way (specialDays.ts).
  const today_ = todaysCategories(data.categories, now);
  return today_.categories
    .filter(
      (c) =>
        // Taken off the board by the admin - "סליחות" after Yom Kippur, say.
        // The website still lists it; only the wall stops showing it.
        !hidden.has(`cat:${c.id}`) &&
        (today_.event !== null || c.system_key === today_.ordinaryKey || !c.system_key),
    )
    .sort((a, b) => (a.system_key ? 0 : 1) - (b.system_key ? 0 : 1) || a.sort_order - b.sort_order)
    .map((c) => ({
      id: c.id,
      title: c.name,
      subcategories: minyanSubcategories(c),
      rows: resolveCategoryDay(minyanim, c, now, zmanim, today),
      isToday: true,
    }));
}

/**
 * Minutes past midnight from a shiur's free-text time ("16:15 · חצי שעה").
 * Untimed entries sort last instead of breaking the order.
 */
export function shiurMinutes(timeText: string | null | undefined): number {
  const match = timeText?.match(/(\d{1,2}):(\d{2})/);
  return match ? Number(match[1]) * 60 + Number(match[2]) : Number.POSITIVE_INFINITY;
}

export function buildSlides(data: BoardData, config: TvConfig, now: Date, zmanim: Zmanim): BoardSlide[] {
  const slides: BoardSlide[] = [];
  const nowMs = now.getTime();
  const hidden = new Set(config.hidden);
  /**
   * A board of parts: what shows is decided by its parts (an announcements
   * part, a shiurim part), and the ordinary board's switches and screens are
   * not in its editor at all. They used to decide anyway, silently: the
   * announcements part said "אין הודעות כרגע" with notices waiting, because
   * no screen of the ordinary board had them.
   */
  const ofParts = config.screenLayout === "composition";

  for (const sc of config.slides) {
    if (!sc.enabled && !(ofParts && (sc.kind === "prayer" || sc.kind === "announcements" || sc.kind === "shiurim"))) continue;
    // Split screen: the side column already shows the zmanim, so the prayer
    // slide uses its timeline layout (the one without a zmanim panel).
    const base = { seconds: sc.seconds, layout: config.screenLayout === "split" && sc.kind === "prayer" ? "timeline" : sc.layout };

    if (sc.kind === "prayer") {
      const schedules = prayerSchedules(data, now, zmanim, hidden, config.prayerDays);
      const withRows = schedules.filter((s) => s.rows.length > 0);
      // Always keep one prayer slide, even empty: it also carries the zmanim.
      for (const s of withRows.length ? withRows : schedules.slice(0, 1)) {
        const pages = splitPrayerRows(s.rows, config.prayerRowsPerScreen);
        pages.forEach((rows, i) => {
          slides.push({
            ...base,
            id: pages.length > 1 ? `prayer:${s.id}:${i}` : `prayer:${s.id}`,
            kind: "prayer",
            title: s.title,
            rows,
            subcategories: s.subcategories,
            isToday: s.isToday,
            ...(pages.length > 1 ? { page: i + 1, pages: pages.length } : {}),
          });
        });
      }
    } else if (sc.kind === "learning") {
      slides.push({ ...base, id: "learning", kind: "learning", national: config.eventNationalAuto });
    } else if (sc.kind === "announcements") {
      const items = (data.announcements ?? []).filter(
        // "בתוקף עד" a date means through that whole day, in Israel. Read as a
        // moment it was UTC midnight, and the notice left the wall at 03:00 of
        // its last day.
        (a) => !hidden.has(`ann:${a.id}`) && (!a.expires_at || a.expires_at.slice(0, 10) >= jerusalemDateKey(new Date(nowMs))),
      );
      if (sc.layout === "spotlight") {
        items.forEach((a, i) =>
          slides.push({ ...base, id: `ann:${a.id}`, kind: "announcements", items: [a], page: i + 1, pages: items.length }),
        );
      } else {
        const pages = Math.ceil(items.length / ANNOUNCEMENTS_PER_PAGE);
        for (let p = 0; p < pages; p += 1)
          slides.push({
            ...base,
            id: `ann:page${p}`,
            kind: "announcements",
            items: items.slice(p * ANNOUNCEMENTS_PER_PAGE, (p + 1) * ANNOUNCEMENTS_PER_PAGE),
            page: p + 1,
            pages,
          });
      }
    } else if (sc.kind === "shiurim") {
      const weekday = jerusalemWeekday(now);
      const items = (data.shiurim ?? [])
        .filter((s) => s.active && !hidden.has(`shiur:${s.id}`) && shiurOn(s, weekday))
        // `sort_order` is the website's ordering; on the wall it read as
        // 16:15, 08:45, 14:15, 15:15. A schedule is scanned by time.
        .sort((a, b) => shiurMinutes(a.time_text) - shiurMinutes(b.time_text));
      if (items.length) slides.push({ ...base, id: "shiurim", kind: "shiurim", items });
    } else if (sc.kind === "slideshow") {
      const images = config.slideshow.images;
      if (images.length)
        slides.push({
          ...base,
          id: "slideshow",
          kind: "slideshow",
          images,
          secondsPerImage: config.slideshow.secondsPerImage,
          // Show every picture once per pass, however long the admin set.
          seconds: images.length * config.slideshow.secondsPerImage,
        });
    }
  }

  const built = slides.length ? slides : [{ id: "learning", kind: "learning", seconds: 30, layout: "cards" } as BoardSlide];
  const board = config.screens?.length && !ofParts ? compose(built, config) : built;
  const withDays = withOccasions(board, built, config, data, now);
  // The screens of pictures take their turns after the rest - an occasion holding the board
  // included, unless it is Shabbat or a festival and the screen is for weekdays (galleries.ts).
  // Shabbat by the calendar too: with its card off, or not on this board, it is Shabbat all the same.
  const weekdays = config.galleries.some((g) => g.enabled && g.pictures.length && g.days !== "all");
  const holy = weekdays && (holyOccasionOn(withDays) || holyNow(config, data, now));
  const galleries = config.galleries
    .filter((g) => g.enabled && g.pictures.length && (g.days === "all" || !holy))
    .map((g): BoardSlide => ({ id: `gallery:${g.id}`, kind: "gallery", seconds: galleryHoldSeconds(g), layout: g.layout, gallery: g }));
  return galleries.length ? [...withDays, ...galleries] : withDays;
}

/**
 * The board with today's occasions on it (occasions.ts): each page its card
 * on a screen of its own, and - when the gabbai chose blocks of the ordinary
 * board for it (announcements, shiurim...) - a screen of those beside it, so
 * the card is never squeezed into a corner of a crowded screen. An occasion
 * that holds the board has it to itself; one that takes turns joins the
 * ordinary screens.
 *
 * None of this happens on a guess. A box that lost power while the router
 * was down can come back believing it is another day, and the board would
 * then hide every time in the building behind "שבת שלום" on a Tuesday and
 * look entirely deliberate about it. On a clock that cannot be trusted
 * (clock.ts) the board stays ordinary.
 */
function withOccasions(board: BoardSlide[], built: BoardSlide[], config: TvConfig, data: BoardData, now: Date): BoardSlide[] {
  if (!checkClock(now).trusted) return board;
  const zmanimOn = (d: Date) => zmanimFor(d, data.settings);
  const { pages } = occasionPagesNow(config, data.settings, now, zmanimOn);
  const shown = pages.filter((p) => pageDisplay(p) !== "off" && !emptyPicturesPage(p));
  if (!shown.length) return board;

  const byBlock = new Map<BlockId, BoardSlide[]>();
  for (const slide of built) {
    const block = SLIDE_KIND_BLOCK[slide.kind];
    if (block) byBlock.set(block, [...(byBlock.get(block) ?? []), slide]);
  }
  const hidden = new Set(config.hidden);
  const endMinutes = occasionPagesEnd(config, data);

  const slides = shown.flatMap((page): BoardSlide[] => {
    const o = page.main.occasion;
    const id = `occasion:${o.id}`;
    const z = zmanimOn(page.main.date);
    const card: BoardSlide = {
      id,
      kind: "occasion",
      seconds: o.seconds,
      layout: "stage",
      page,
      settings: data.settings ?? null,
      endMinutes,
      schedules: o.elements.includes("prayers") ? prayerSchedules(data, page.main.date, z, hidden) : [],
    };
    // Its own screen, built in the composer: the card a block among the
    // board's, each where the gabbai put it - one screen, as arranged.
    if (o.screen) {
      const own = o.screen;
      const parts: ComposedPart[] = own.blocks.flatMap((entry): ComposedPart[] => {
        if (entry.block === CARD_BLOCK) return [{ block: entry.block, area: entry.area, slide: card }];
        // The zmanim are a panel with no slide; the bars are drawn by the board around the screen.
        if (entry.block === "zmanim") return [{ block: entry.block, area: entry.area }];
        if (isCustomBlock(entry.block)) {
          const box = config.customBoxes.find((b) => b.id === entry.block);
          return box ? [{ block: entry.block, area: entry.area, custom: box }] : [];
        }
        return (byBlock.get(entry.block) ?? []).map((slide) => ({ block: entry.block, area: entry.area, slide }));
      });
      return [
        {
          id: `${id}:screen`,
          kind: "composed",
          seconds: o.seconds,
          layout: "composed",
          screen: { ...own, id: `${id}:screen`, name: o.name, seconds: o.seconds },
          parts,
        },
      ];
    }
    const blocks = [...new Set([o, ...page.with.map((w) => w.occasion)].flatMap((x) => x.blocks))];
    // On a board of parts that screen would draw the board itself again - a
    // second "ראש חודש" that looked like the ordinary board (אושר של יהודי,
    // 11.10.2026) - so it is not made there at all.
    const parts: ComposedPart[] =
      o.blocksOff || config.screenLayout === "composition"
        ? []
        : blocks.flatMap((block) => (byBlock.get(block) ?? []).map((slide) => ({ block, slide })));
    if (!parts.length) return [card];
    const name = `${o.name} · מהלוח`;
    return [
      card,
      {
        id: `${id}:blocks`,
        kind: "composed",
        seconds: o.seconds,
        layout: "composed",
        screen: { id: `${id}:blocks`, name, seconds: o.seconds, blocks: blocks.map((block) => ({ block })) },
        parts,
      },
    ];
  });
  const hold = shown.some((p) => pageDisplay(p) === "hold");
  if (!hold) {
    // The board's screens the occasion chose to take turns with (alongside.ts); a board of parts chooses its pages in TvApp.
    const allowed = allowedBoardPages(shown);
    const beside = allowed && config.screenLayout !== "composition" && config.screens?.length
      ? board.filter((s) => s.kind !== "composed" || allowed.has(s.screen.id))
      : board;
    return [...beside, ...slides];
  }
  // The ordinary screens are put aside, not what is in them: a kit worn on the occasion's screen still lists the day's prayers and shiurim.
  // The notices with them: "הודעות הקהילה" of the Shabbat kit said "אין הודעות כרגע" whatever was written (17.12.2026).
  const nowMinutes = jerusalemMinutes(now);
  const aside = built.filter((s) => s.kind === "prayer" || s.kind === "shiurim" || s.kind === "announcements");
  /**
   * On the evening before, a day with no prayers left to list - מוצאי שבת
   * before a fast on Sunday - gives its frame to the coming day's own, rather
   * than "לא הוגדרו תפילות להיום" until midnight (17.12.2026). A day that has
   * prayers keeps them: tonight's ערבית is still to come.
   */
  return slides.map((s) => {
    if (s.kind !== "occasion") return s;
    // From candle lighting the board is Shabbat's: Friday's own morning ("שחרית יום שישי 08:30") is not its prayer, nor its lessons that are over.
    // The evening before the occasion's day: Friday night before Shabbat, מוצאי שבת before a fast on Sunday.
    const ahead = jerusalemDateKey(s.page.main.date) > jerusalemDateKey(now);
    const eve = ahead && s.page.main.occasion.window === "holy";
    // And on that evening the prayers still to come tonight, then the coming day's own: Friday's מנחה that is over gave way to
    // Shabbat morning's שחרית, מנחה גדולה and מנחה קטנה (the gabbai of נתיב מאיר, 17.12.2026).
    // So too on מוצאי שבת before עשרה בטבת: Shabbat's prayers that are over gave way to the fast's own (נתיב מאיר, 18.12.2026).
    const tomorrow = !ahead ? [] : prayerSchedules(data, s.page.main.date, zmanimOn(s.page.main.date), hidden).filter((d) => d.rows.length > 0).map((d): BoardSlide => ({ id: `prayer:${d.id}:tomorrow`, kind: "prayer", seconds: s.seconds, layout: "split", title: d.title, rows: d.rows, subcategories: d.subcategories as MinyanSubcategory[], isToday: true, tomorrow: true }));
    const content = !ahead ? aside : [...aside.map((x) => (x.kind === "prayer" ? { ...x, rows: x.rows.filter((r) => r.minutes >= nowMinutes && (!eve || r.minyan.prayer !== "shacharit" || /שבת|חג/.test(r.minyan.label))) } : x.kind === "shiurim" ? { ...x, items: x.items.filter((i) => shiurMinutes(i.time_text) >= nowMinutes) } : x)), ...tomorrow];
    const listed = content.some((x) => x.kind === "prayer" && x.rows.length > 0);
    const coming = listed ? [] : s.schedules.filter((d) => d.rows.length > 0).map((d): BoardSlide => ({ id: `prayer:${d.id}`, kind: "prayer", seconds: s.seconds, layout: "split", title: d.title, rows: d.rows, subcategories: d.subcategories as MinyanSubcategory[], isToday: true }));
    const own = coming.length ? [...content.filter((x) => x.kind !== "prayer"), ...coming] : content;
    return own.length ? { ...s, content: own } : s;
  });
}

const occasionPagesEnd = (config: TvConfig, data: BoardData) =>
  data.settings?.shabbat_end_minutes ?? config.shabbat.endMinutesAfterSunset;

/**
 * Whether it is Shabbat or a festival now by the calendar - from candle
 * lighting to its end, the window of the Shabbat card itself - whether or not
 * a card of it is on the board: a screen of pictures for weekdays ("גם בשבת
 * ובחג" off) stays off then. On a clock that cannot be trusted it is taken as
 * so: that screen is not risked on what may be a Shabbat.
 */
export function holyNow(config: TvConfig, data: BoardData, now: Date): boolean {
  if (!checkClock(now).trusted) return true;
  const endMinutes = occasionPagesEnd(config, data);
  const zmanimOn = (d: Date) => zmanimFor(d, data.settings);
  return shabbatNow(now, data.settings, endMinutes) !== null || holyWindow(now, zmanimOn(now), zmanimOn, endMinutes) !== null;
}

/** Whether an occasion kept like Shabbat (from candle lighting) is on the board: nothing counts down then. */
export function holyOccasionOn(slides: BoardSlide[]): boolean {
  const holy = (s: BoardSlide | undefined): boolean =>
    s?.kind === "occasion" &&
    [s.page.main, ...s.page.with].some((a) => a.occasion.window === "holy" || a.occasion.id === SHABBAT_ID);
  return slides.some((s) => holy(s) || (s.kind === "composed" && s.parts.some((p) => holy(p.slide))));
}

/**
 * The screens a gabbai built, filled with the content just worked out.
 *
 * Composing rather than building again is the whole reason this is safe to
 * turn on: which minyanim belong to today, which notices have not expired,
 * how announcements divide into pages - all of that stays in buildSlides,
 * unchanged, still covered by the tests it already had. A screen only decides
 * which of those pieces stand together and where.
 *
 * A screen whose blocks all turned out empty is dropped rather than shown:
 * on a Monday with no announcements, a screen of nothing but announcements
 * would otherwise take its turn on the wall as a blank rectangle. If that
 * leaves nothing at all, the board falls back to what it would have shown
 * before the composer existed.
 */
function compose(slides: BoardSlide[], config: TvConfig): BoardSlide[] {
  const byBlock = new Map<BlockId, BoardSlide[]>();
  for (const slide of slides) {
    const block = SLIDE_KIND_BLOCK[slide.kind];
    if (!block) continue;
    const list = byBlock.get(block);
    if (list) list.push(slide);
    else byBlock.set(block, [slide]);
  }

  const screens = readScreens(config);

  const out: BoardSlide[] = [];
  for (const screen of screens) {
    // The Shabbat screen and the day's screen were screens of their own; they
    // are occasions now (occasions.ts reads them from here), shown in their
    // time with what the gabbai chose for them - never on an ordinary day.
    if (dayScreen(screen)) continue;
    // The prayer panel carries its own zmanim in most of its layouts, so a
    // screen that also has the zmanim block would show them twice - which is
    // the exact duplication this change exists to remove, appearing in the
    // first thing it drew. `timeline` is the prayer layout without that
    // panel; the split board already used it for the same reason.
    const ownZmanim = screen.blocks.some((b) => b.block === "zmanim");
    const parts: ComposedPart[] = [];
    for (const entry of screen.blocks) {
      // The zmanim have no slide anywhere - they are a panel - so they are
      // carried as a part with no content and drawn by the composed view.
      if (entry.block === "zmanim") {
        parts.push({ block: entry.block, area: entry.area });
        continue;
      }
      // The day's line on an ordinary screen is the occasion's banner now.
      if (entry.block === "festival" || entry.block === "shabbat") continue;
      // A box added by hand says what it says; one since deleted is simply not drawn.
      if (isCustomBlock(entry.block)) {
        const box = config.customBoxes.find((b) => b.id === entry.block);
        if (box) parts.push({ block: entry.block, area: entry.area, custom: box });
        continue;
      }
      for (const slide of byBlock.get(entry.block) ?? [])
        parts.push({
          block: entry.block,
          area: entry.area,
          slide:
            ownZmanim && slide.kind === "prayer" && slide.layout !== "timeline"
              ? { ...slide, layout: "timeline" }
              : slide,
        });
    }
    // Bars are drawn by the board around the slide, not inside it.
    const body = parts.filter((p) => p.slide || p.block === "zmanim" || p.custom);
    if (!body.length) continue;
    out.push({
      id: `screen:${screen.id}`,
      kind: "composed",
      seconds: screen.seconds > 0 ? screen.seconds : 3600,
      layout: "composed",
      screen,
      parts: body,
    });
  }
  return out.length ? out : slides;
}

/** Which block each kind of built slide belongs to. */
const SLIDE_KIND_BLOCK: Partial<Record<BoardSlide["kind"], BlockId>> = {
  prayer: "prayers",
  learning: "learning",
  announcements: "announcements",
  shiurim: "shiurim",
  slideshow: "slideshow",
};

/** The rows a composed screen lays its parts out in. */
export function composedRows(parts: ComposedPart[], grid?: ScreenRow[]): ComposedPart[][] {
  return composedLayout(parts, grid).map((r) => r.parts);
}

/**
 * The parts of a composed screen as rows, with each part's width in its row
 * and each row's height (grid.ts) - the hand arrangement when the screen
 * has one, the areas otherwise.
 */
export function composedLayout(
  parts: ComposedPart[],
  grid?: ScreenRow[],
): { parts: ComposedPart[]; widths: number[]; height: number }[] {
  const entries = parts.map((p) => ({ block: p.block, area: p.area }));
  const taken = new Set<ComposedPart>();
  return arrange(entries, grid).map((row) => ({
    widths: row.widths,
    height: row.height,
    parts: row.entries.map((e) => {
      // Several parts can share a block (two prayer schedules, paged
      // announcements); each row slot takes the next one not yet placed.
      const found = parts.find((p) => p.block === e.block && p.area === e.area && !taken.has(p));
      const part = found ?? parts.find((p) => p.block === e.block)!;
      taken.add(part);
      return part;
    }),
  }));
}

/** Zmanim for the calendar day of `now`, recomputed once a day, not every second. */
export function useDayZmanim(now: Date, settings: Settings | null): Zmanim {
  const dayStamp = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 12).getTime();
  return useMemo(() => zmanimFor(new Date(dayStamp), settings), [dayStamp, settings]);
}

/** Minutes past midnight in Jerusalem, the scale ResolvedMinyan.minutes uses. */
export function jerusalemMinutes(date: Date): number {
  const [h, m] = formatTime(date).split(":");
  return Number(h) * 60 + Number(m);
}

/** "הבא" and what is over, by the website's own rule (minyan-time.ts). */
export { minyanNow };

export interface BoardPrayerDay {
  key: string;
  /** The day's name ("יום שישי"); empty for today. */
  title: string;
  isToday: boolean;
  rows: ResolvedMinyan[];
}

/**
 * The prayer slides as days, for a frame that shows one day at a time (the
 * medallion, the painted boards): today's tabs together, in the order of the
 * day, and then each other day of the week the board was set to show, in the
 * order planWeek gave. Today alone when the board shows today only.
 */
export function prayerDaysOf(slides: BoardSlide[]): BoardPrayerDay[] {
  const days: BoardPrayerDay[] = [];
  const seen = new Set<string>();
  for (const s of slides) {
    if (s.kind !== "prayer") continue;
    const isToday = s.isToday !== false;
    const key = isToday ? "today" : s.id.replace(/^prayer:/, "").replace(/:\d+$/, "");
    let day = days.find((d) => d.key === key);
    if (!day) {
      day = { key, title: isToday ? "" : s.title, isToday, rows: [] };
      if (isToday) days.unshift(day);
      else days.push(day);
    }
    for (const r of s.rows) {
      if (seen.has(`${key}:${r.minyan.id}`)) continue;
      seen.add(`${key}:${r.minyan.id}`);
      day.rows.push(r);
    }
  }
  for (const d of days) d.rows.sort((a, b) => a.minutes - b.minutes);
  return days;
}
