import { expect, type Page, type Route } from "@playwright/test";
import { normalizeTvConfig } from "../../src/tv/config";
import { readOccasions } from "../../src/tv/occasions";

/**
 * The editor, with its database answered from here.
 *
 * The TV editor is admin-only, and a test machine has no session. Rather than
 * skip the editor's own tests (as the admin specs do when no credentials are
 * configured), every Supabase call it makes is answered with a fixture, so
 * the real panel runs against a known board on any machine.
 *
 * `saved` holds what the "database" currently has, so a save can be read back
 * and a discard can be checked against it.
 */
export interface EditorServer {
  /** The config the fake database holds, as the editor last saved it. */
  saved: () => Record<string, unknown>;
  /** How many times the editor wrote to it. */
  writes: () => number;
  /** The shared library, as the "database" now holds it: its items, and this gabbai's order of it. */
  library: () => { items: Array<{ id: string; kind: string; name: string; data: unknown; created_by: string }>; order: Record<string, unknown> | null };
}

/**
 * The one synagogue these tests are about.
 *
 * The editor now settles which synagogue it is editing before it reads
 * anything, exactly as the real admin page does, so the fixture has to
 * answer that question too - otherwise every query is correctly disabled
 * and the board renders nothing at all.
 */
const COMMUNITY = { id: "community-1", slug: "main", name: "בית הכנסת אושר של יהודי" };

const SETTINGS = {
  id: "default",
  name: "בית הכנסת אושר של יהודי",
  address: "מצדה 9, בני ברק",
  city: "בני ברק",
  latitude: 32.0853,
  longitude: 34.7818,
  timezone: "Asia/Jerusalem",
  candle_lighting_minutes: 20,
  havdalah_minutes: 42,
};

const minyan = (id: string, label: string, fixed: string, order: number) => ({
  id,
  label,
  prayer: label,
  day_type: "weekday",
  time_mode: "fixed",
  fixed_time: fixed,
  relative_to: null,
  offset_minutes: 0,
  category_id: "c1",
  sort_order: order,
  active: true,
  note: "",
  room: "",
  reminder_minutes: 0,
  notification_enabled: false,
  created_at: "2026-01-01T00:00:00Z",
  updated_at: "2026-01-01T00:00:00Z",
});

const MINYANIM = [
  minyan("m1", "שחרית א'", "06:15:00", 1),
  minyan("m2", "מנחה", "13:30:00", 2),
  { ...minyan("m3", "סליחות א'", "05:45:00", 1), category_id: "c2", day_type: "custom" },
];

/*
 * The board shows the tab of the day it is (ימות החול, יום שישי, שבת). The
 * fixture's day tab stands for whatever day the tests run on, so they do not
 * pass on a Thursday and fail on a Friday.
 */
const TODAY_KEY = (() => {
  const day = new Intl.DateTimeFormat("en-US", { weekday: "short", timeZone: "Asia/Jerusalem" }).format(new Date());
  return day === "Fri" ? "friday" : day === "Sat" ? "shabbat" : "weekday";
})();

const CATEGORIES = [
  { id: "c1", name: "ימות החול", system_key: TODAY_KEY, sort_order: 1, active: true, visible_from: null, visible_until: null },
  // A second panel, the one an admin takes off the board once the season is
  // over - the case this was built for.
  { id: "c2", name: "סליחות", system_key: null, sort_order: 2, active: true, visible_from: null, visible_until: null },
];

const ANNOUNCEMENTS = [
  // A deliberately long notice: the card has to shrink its type to fit it
  // (src/tv/useFitText.ts) instead of cutting the last lines off.
  {
    id: "a2",
    title: "הודעה ארוכה במיוחד לבדיקת ההתאמה האוטומטית של גודל הטקסט",
    body: [
      "הציבור מתבקש לשים לב לשינויים בזמני התפילות בשבוע הקרוב, בעקבות ימי החג.",
      "שחרית תתקיים בשעה שש וחצי, מנחה עשר דקות לפני השקיעה, וערבית מיד אחריה.",
      "בנוסף, השיעור הקבוע של יום שלישי יתקיים השבוע ביום רביעי באותה השעה.",
      "מי שמעוניין להצטרף לסעודה שלישית מתבקש להירשם אצל הגבאים עד יום חמישי.",
      "תודה לכל המתנדבים שסייעו בהכנת בית הכנסת, ויישר כוח לכל הקהל הקדוש.",
    ].join("\n"),
    active: true,
    sort_order: 1,
    starts_at: null,
    ends_at: null,
    image_url: null,
  },
  { id: "a1", title: "שיעור העמוד היומי", body: "כל יום בשעה 16:15", active: true, sort_order: 2, starts_at: null, ends_at: null, image_url: null },
];

// Every day (schedule_type, shiurDays.ts): the old "days" field is read no more, and with it no shiur
// was on the board on any day - the composer's sketch had no shiurim block to move (18.12.2026).
const SHIURIM = [
  { id: "s1", title: "דף יומי", teacher: "הרב נתי פורטנוי", time_text: "08:45", schedule_type: "daily", day_of_week: null, active: true, sort_order: 1 },
  // The one whose page turns over every day, so the board's computed line
  // is exercised rather than only its absence.
  { id: "s2", title: "עמוד היומי", teacher: "הרב יעקב טננבוים", time_text: "16:15 · חצי שעה", schedule_type: "daily", day_of_week: null, active: true, sort_order: 2 },
];

/** Answers every request the editor makes, and remembers what it saved. */
export async function serveEditor(
  page: Page,
  config: Record<string, unknown> = {},
  {
    designView = "scroll",
    minyanim,
    occasionsAsTheyAre = false,
  }: {
    designView?: "switch" | "scroll";
    /** The day's minyanim, in place of the fixture's (fixed "HH:MM:SS", weekday). */
    minyanim?: [string, string][];
    /**
     * The board's occasions with today's defaults. Otherwise a board that
     * saved none takes turns with each day of the calendar, as it did before
     * a day had the board to itself by default (alongside.ts) - so these
     * specs, run on Chanukah or Rosh Chodesh, still find the board itself.
     */
    occasionsAsTheyAre?: boolean;
  } = {},
): Promise<EditorServer> {
  /*
   * The design tab's topics: the specs of each topic's tools read them all
   * down the page ("scroll"); one at a time, the gabbai's default, is
   * tv-design-topics.spec.ts's. Set on the first load only - a choice made
   * on the page then stays through a reload, as it does for the gabbai.
   */
  await page.addInitScript((view) => {
    try {
      if (localStorage.getItem("tv-design-view") === null) localStorage.setItem("tv-design-view", view);
      // The library's folders all open: the specs of the kits and parts find them where they are (library folders: tv-library.spec.ts).
      for (const key of ["tv-library-open:kits", "tv-library-open:parts"]) if (localStorage.getItem(key) === null) localStorage.setItem(key, JSON.stringify("all"));
    } catch {
      /* no storage: the page's own default */
    }
  }, designView);
  if (!occasionsAsTheyAre && !(Array.isArray(config.occasions) && config.occasions.length)) {
    config = {
      ...config,
      occasions: readOccasions(normalizeTvConfig(config)).map((o) =>
        o.display === "hold" && o.window !== "holy" && o.id !== "shabbat" ? { ...o, display: "turns" as const } : o,
      ),
    };
  }
  let saved: Record<string, unknown> = config;
  let writes = 0;
  // The shared library (tv_library_items, tv_library_order): kept here, as the database would.
  let libraryItems: Array<{ id: string; kind: string; name: string; data: unknown; created_by: string; created_at: string }> = [];
  let libraryOrder: Record<string, unknown> | null = null;
  const USER = "00000000-0000-0000-0000-000000000001";
  // As the database does (tv_config_versions): each save keeps the board it replaced.
  const versions: Array<{ id: string; saved_at: string; replaced_at: string; config: Record<string, unknown> }> = [];

  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });

  // The library's logos are served here, so the board draws real images.
  await page.route("https://logos.test/**", (route) =>
    route.fulfill({
      status: 200,
      contentType: "image/svg+xml",
      body: `<svg xmlns="http://www.w3.org/2000/svg" width="240" height="80"><rect width="240" height="80" rx="12" fill="${route.request().url().includes("dark") ? "#f5d77a" : "#1d2b55"}"/><text x="120" y="52" font-size="34" text-anchor="middle" fill="${route.request().url().includes("dark") ? "#1d2b55" : "#fff"}">LOGO</text></svg>`,
    }),
  );
  await page.route("**/auth/v1/**", (route) =>
    json(route, { id: "00000000-0000-0000-0000-000000000001", email: "qa@example.com" }),
  );

  await page.route("**/rest/v1/**", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const table = url.pathname.split("/rest/v1/")[1]?.split("?")[0] ?? "";
    const method = request.method();

    const idOf = () => url.searchParams.get("id")?.replace(/^eq\./, "");
    if (table === "tv_library_items" && method !== "GET") {
      if (method === "POST") {
        const body = request.postDataJSON() as { kind: string; name: string; data: unknown };
        const row = { id: crypto.randomUUID(), kind: body.kind, name: body.name, data: body.data, created_by: USER, created_at: new Date().toISOString() };
        libraryItems.push(row);
        return json(route, [row], 201);
      }
      if (method === "PATCH") {
        const body = request.postDataJSON() as Record<string, unknown>;
        libraryItems = libraryItems.map((r) => (r.id === idOf() ? { ...r, ...body } : r));
        return json(route, libraryItems.filter((r) => r.id === idOf()));
      }
      if (method === "DELETE") {
        const gone = libraryItems.filter((r) => r.id === idOf());
        libraryItems = libraryItems.filter((r) => r.id !== idOf());
        return json(route, gone);
      }
    }
    if (table === "tv_library_order" && (method === "POST" || method === "PATCH")) {
      const body = request.postDataJSON() as { library: Record<string, unknown> };
      libraryOrder = body.library;
      return json(route, [{ user_id: USER, library: libraryOrder }], 201);
    }

    if (method === "PATCH" || method === "POST" || method === "PUT") {
      if (table === "tv_config") {
        const body = request.postDataJSON() as { config?: Record<string, unknown> };
        if (body?.config) {
          versions.unshift({
            id: `v${versions.length + 1}`,
            saved_at: new Date(Date.now() - 3_600_000).toISOString(),
            replaced_at: new Date().toISOString(),
            config: saved,
          });
          saved = body.config;
        }
        writes += 1;
        // The row written, as the database answers .select() - so the save is not retried.
        return json(route, [{ updated_at: new Date().toISOString() }]);
      }
      return json(route, [], 204);
    }

    switch (table) {
      case "communities":
        return json(route, [COMMUNITY]);
      case "tv_config":
        // .maybeSingle() asks for one row.
        return json(route, { config: saved, updated_at: new Date().toISOString() });
      case "tv_devices":
        return json(route, []);
      case "settings":
        return json(route, SETTINGS);
      case "minyanim":
        return json(route, minyanim ? minyanim.map(([label, at], i) => minyan(`mx${i}`, label, at, i + 1)) : MINYANIM);
      case "minyan_categories":
        return json(route, CATEGORIES);
      case "announcements":
        return json(route, ANNOUNCEMENTS);
      case "shiurim":
        return json(route, SHIURIM);
      case "logo_library":
        return json(route, LOGO_LIBRARY);
      case "tv_library_items":
        return json(route, libraryItems);
      case "tv_library_order":
        return json(route, libraryOrder ? [{ user_id: USER, library: libraryOrder }] : []);
      case "tv_config_versions": {
        const id = url.searchParams.get("id")?.replace(/^eq\./, "");
        if (id) return json(route, { config: versions.find((v) => v.id === id)?.config ?? {} });
        return json(route, versions.map(({ config: _c, ...v }) => v));
      }
      default:
        return json(route, []);
    }
  });

  return { saved: () => saved, writes: () => writes, library: () => ({ items: libraryItems, order: libraryOrder }) };
}

/** The shared logo library, as the logo_library table returns it. */
export const LOGO_LIBRARY = [
  {
    id: "lib-1",
    name: "לוגו בדיקה",
    url: "https://logos.test/light.svg",
    path: null,
    url_dark: "https://logos.test/dark.svg",
    path_dark: null,
  },
];

/**
 * Nothing on the page has been left unclickable.
 *
 * A modal that closes badly leaves `pointer-events: none` on the body, and
 * the board then looks perfectly fine while nothing responds - the freeze
 * that was reported twice. The sentinel button lives outside every panel, so
 * a click that does not reach it means the page is stuck.
 */
export async function expectNotFrozen(page: Page, step: string): Promise<void> {
  // A dialog locks the page while it closes; that is fine as long as it lets
  // go. Anything still locked after two seconds is the freeze itself.
  const deadline = Date.now() + 2000;
  let pointerEvents = "none";
  while (Date.now() < deadline) {
    pointerEvents = await page.evaluate(() => getComputedStyle(document.body).pointerEvents);
    if (pointerEvents !== "none") break;
    await page.waitForTimeout(100);
  }
  if (pointerEvents === "none") throw new Error(`the page is frozen after: ${step}`);
  const before = await page.evaluate(() => (window as { __sentinel?: number }).__sentinel ?? 0);
  await page.locator("#sentinel").click({ timeout: 4000 });
  const after = await page.evaluate(() => (window as { __sentinel?: number }).__sentinel ?? 0);
  if (after !== before + 1) throw new Error(`a click did not reach the page after: ${step}`);
}

/**
 * Waits for an element to stop moving: the fonts arrive after the first
 * layout and every line above it can change height. A test that measures a
 * place and then drags to it must measure it settled, or it aims at where
 * the element was.
 */
export async function settled(locator: import("@playwright/test").Locator) {
  await locator.page().evaluate(() => document.fonts?.ready);
  let last = "";
  for (let i = 0; i < 40; i += 1) {
    const box = await locator.boundingBox();
    const now = box ? `${Math.round(box.x)},${Math.round(box.y)},${Math.round(box.width)},${Math.round(box.height)}` : "";
    if (now && now === last) return;
    last = now;
    await locator.page().waitForTimeout(100);
  }
}

/**
 * A colour chosen in the editor's own colour panel (ColorPick.tsx): the box
 * opens it at the foot of the window, the colour's code is typed, and "סיום".
 * The browser's colour box it replaced was filled directly; this one is not
 * an input.
 */
export async function pickColour(scope: Page | import("@playwright/test").Locator, label: string, hex: string) {
  const page = "page" in scope && typeof scope.page === "function" ? scope.page() : (scope as Page);
  await scope.getByRole("button", { name: label, exact: true }).first().click();
  const panel = page.getByTestId("color-panel");
  await panel.getByLabel("קוד הצבע").fill(hex);
  await panel.getByRole("button", { name: "סיום" }).click();
}

/**
 * The floating panel of what was chosen, folded and moved to the lower corner,
 * out of the way of the controls a test goes on to use - as a gabbai drags it.
 */
export async function movePanelAside(page: Page) {
  const panel = page.getByTestId("part-context-panel");
  // In the page or beside the board it covers nothing.
  if (!(await panel.count()) || (await panel.getAttribute("data-place")) !== "float") return;
  const fold = panel.getByRole("button", { name: "מזעור החלון" });
  if (await fold.count()) await fold.click();
  const h = (await panel.getByTestId("part-context-handle").boundingBox())!;
  const size = page.viewportSize()!;
  await page.mouse.move(h.x + h.width - 8, h.y + 10);
  await page.mouse.down();
  await page.mouse.move(size.width, size.height, { steps: 4 });
  await page.mouse.up();
}

/**
 * A choice of the editor's one menu of its layout ("פריסה ותצוגה"): where the
 * board stands ("זה לצד זה", "תצוגה למעלה") or how one goes around it
 * ("לשוניות", "תפריט נושאים בצד", "חיפוש").
 */
export async function editorLayout(page: Page, name: string) {
  await expect(page.getByRole("menu")).toHaveCount(0);
  await page.getByTestId("view-menu").first().click();
  await page.getByRole("menuitemradio", { name, exact: true }).click();
}
