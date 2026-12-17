/** The two Shabbat rooms of 17.12.2026: offered among Shabbat's kits, and with something of the day where the synagogue wrote nothing. */
import { existsSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { zmanimFor } from "@community/lib/minyan-time";
import { boardConfig } from "./boardConfig";
import { catalogCategory } from "./catalogCategories";
import { DEFAULT_TV_CONFIG, normalizeTvConfig } from "./config";
import { readOccasions } from "./occasions";
import { remoteKitsNow } from "./remoteKits";
import { ROOM_DESIGNS } from "./roomDesigns";
import { TvBoard } from "./TvBoard";
import { buildSlides, type BoardData } from "./useBoardData";

afterEach(cleanup);
const IDS = ["d_room_shabbatsky", "d_room_shabbatnight"];
const minyan = (id: string, day: string, prayer: string, label: string, at: string) =>
  ({ id, prayer, label, day_type: day, category_id: null, time_mode: "fixed", fixed_time: at, relative_to: null, offset_minutes: 0, active: true, active_from: null, active_until: null, note: "", room: "", sort_order: 1 }) as never;
const data = (minyanim: unknown[], announcements: unknown[] = []): BoardData => ({
  settings: null, categories: [], overrides: [], announcements: announcements as never, minyanim: minyanim as never, shiurim: [],
  stale: false, anyLoaded: true, sync: { status: "live", lastSyncedAt: null },
});
const draw = (design: string, d: BoardData, at: Date) => {
  const raw = normalizeTvConfig({ ...structuredClone(DEFAULT_TV_CONFIG), screenLayout: "composition" });
  const base = normalizeTvConfig({ ...raw, occasions: readOccasions(raw).map((o) => (o.id === "shabbat" ? { ...o, design } : o)) });
  const zmanim = zmanimFor(at, null);
  const slides = buildSlides(d, base, at, zmanim);
  const config = boardConfig(base, { deviceClass: "tv", now: at, settings: null, slideId: slides[0].id });
  return render(<TvBoard data={d} config={config} now={at} zmanim={zmanim} slides={slides} index={0} cycle={0} progress={0} paused={false} />).container;
};
const friday = new Date("2026-12-18T20:00:00+02:00"), shabbat = new Date("2026-12-19T10:00:00+02:00");
const box = (c: HTMLElement, b: string) => c.querySelector<HTMLElement>(`[data-content-binding="${b}"]`);

describe("the Shabbat rooms", () => {
  it("are offered for Shabbat, in the editor and from the remote", () => {
    const config = normalizeTvConfig({});
    const offered = remoteKitsNow(config, readOccasions(config).find((o) => o.id === "shabbat")!, []).kits.map((k) => k.id);
    for (const id of IDS) {
      const kit = ROOM_DESIGNS.find((d) => d.id === id)!;
      expect(catalogCategory(kit)).toBe("שבת");
      expect(offered).toContain(id);
      expect(existsSync(`public${kit.values.elements![0].image}`)).toBe(true);
      expect(existsSync(`public/new-shul-assets/thumbs/${id}.webp`)).toBe(true);
    }
  });

  for (const id of IDS) {
    it(`${id}: Shabbat's prayers when there are any, else the Shema, the parasha and the haftarah - the heading with them`, () => {
      const full = draw(id, data([minyan("1", "shabbat", "shacharit", "שחרית שבת", "08:30:00"), minyan("2", "shabbat", "mincha", "מנחה שבת", "16:00:00")]), shabbat);
      expect(box(full, "prayers")!.textContent).toContain("08:30");
      expect(full.textContent).toContain("זמני תפילה");
      expect(box(full, "shabbatDay")).toBeNull();
      cleanup();
      const bare = draw(id, data([]), shabbat);
      expect(box(bare, "prayers")).toBeNull();
      expect(box(bare, "shabbatDay")!.textContent).toContain("ויגש");
      expect(bare.textContent).not.toContain("זמני תפילה");
      expect(bare.textContent).not.toContain("לא הוגדרו");
      expect(bare.textContent).not.toContain("אין הודעות");
    });
  }

  it("on Friday night Friday's morning is not listed, and its Shabbat prayers are", () => {
    const own = [minyan("1", "friday", "shacharit", "שחרית יום שישי", "08:30:00")];
    expect(box(draw(IDS[0], data(own), friday), "shabbatDay")).not.toBeNull();
    cleanup();
    const tonight = [...own, minyan("2", "friday", "arvit", "קבלת שבת", "17:30:00")];
    const eve = box(draw(IDS[0], data(tonight), new Date("2026-12-18T17:00:00+02:00")), "prayers")!;
    expect(eve.textContent).toContain("קבלת שבת");
    expect(eve.textContent).not.toContain("08:30");
    cleanup();
    // Later that night what was tonight's is over, and Shabbat morning's own are listed - not over, the first of them next (17.12.2026).
    const night = box(draw(IDS[0], data([...tonight, minyan("3", "shabbat", "shacharit", "שחרית שבת", "09:00:00")]), friday), "prayers")!;
    expect(night.textContent).toContain("שחרית שבת");
    expect(night.textContent).not.toContain("קבלת שבת");
    expect(night.querySelector("[data-next]")?.textContent).toBe("09:00");
  });

  it("on Shabbat no telephone and no code to call it, and the synagogue's name over Shabbat's greeting", () => {
    const d = data([]);
    const raw = normalizeTvConfig({ ...structuredClone(DEFAULT_TV_CONFIG), screenLayout: "composition", signature: { enabled: true, card: true, phone: "050-0000000", topic: "לכל נושא", cardPlace: "strip", bsd: true, logo: null } });
    const base = normalizeTvConfig({ ...raw, occasions: readOccasions(raw).map((o) => (o.id === "shabbat" ? { ...o, design: IDS[0] } : o)) });
    const show = (at: Date) => {
      const zmanim = zmanimFor(at, null);
      const slides = buildSlides(d, base, at, zmanim);
      const config = boardConfig(base, { deviceClass: "tv", now: at, settings: null, slideId: slides[0].id });
      return render(<TvBoard data={d} config={config} now={at} zmanim={zmanim} slides={slides} index={0} cycle={0} progress={0} paused={false} />).container;
    };
    const holy = show(shabbat);
    expect(holy.querySelector('[data-testid="tv-signature-strip"]')).toBeNull();
    expect(holy.textContent).not.toContain("050-0000000");
    expect(box(holy, "title")).not.toBeNull();
    expect(box(holy, "shabbatTitle")!.textContent).toContain("ויגש");
    cleanup();
    expect(show(new Date("2026-12-21T10:00:00+02:00")).querySelector('[data-testid="tv-signature-strip"]')).not.toBeNull();
  });

  it("Shabbat's start and end as the synagogue wrote them on the day's occasion", () => {
    const raw = normalizeTvConfig({ ...structuredClone(DEFAULT_TV_CONFIG), screenLayout: "composition" });
    const items = [{ id: "in", kind: "time", label: "כניסת שבת", value: "16:03" }, { id: "out", kind: "time", label: "צאת השבת", value: "17:18" }];
    const base = normalizeTvConfig({ ...raw, occasions: readOccasions(raw).map((o) => (o.id === "shabbat" ? { ...o, design: IDS[1], items } : o)) });
    const zmanim = zmanimFor(shabbat, null);
    const slides = buildSlides(data([]), base, shabbat, zmanim);
    const config = boardConfig(base, { deviceClass: "tv", now: shabbat, settings: null, slideId: slides[0].id });
    const c = render(<TvBoard data={data([])} config={config} now={shabbat} zmanim={zmanim} slides={slides} index={0} cycle={0} progress={0} paused={false} />).container;
    expect(box(c, "shabbatIn")!.textContent).toContain("16:03");
    expect(box(c, "shabbatOut")!.textContent).toContain("17:18");
  });

  it("notices take their own place when there are any", () => {
    // The Shabbat sky has none since the gabbai laid it out (17.12.2026): the prayers, the zmanim, "בואי בשלום" and Shabbat's times.
    const c = draw(IDS[1], data([], [{ id: "n", title: "קידוש", body: "אחרי התפילה", expires_at: null }]), shabbat);
    expect(box(c, "announcements")!.textContent).toContain("קידוש");
    expect(c.textContent).toContain("הודעות הקהילה");
  });
});
