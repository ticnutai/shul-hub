/** The kit of the tenth of Tevet: the fast's times, the prayers a line for each, the notices - or the shiurim while there are none. */
import { existsSync } from "node:fs";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { zmanimFor } from "@community/lib/minyan-time";
import { formatTime } from "@/community/lib/zmanim";
import { boardConfig } from "./boardConfig";
import { catalogCategory } from "./catalogCategories";
import { DEFAULT_TV_CONFIG, normalizeTvConfig } from "./config";
import { fastTimes } from "./elementContent";
import { ASARA_BTEVET_DESIGN, readOccasions } from "./occasions";
import { ROOM_DESIGNS } from "./roomDesigns";
import { TvBoard } from "./TvBoard";
import { buildSlides, type BoardData } from "./useBoardData";

afterEach(cleanup);
const day = new Date("2026-12-20T12:40:00+02:00");
const minyan = (id: string, prayer: string, label: string, at: string) =>
  ({ id, prayer, label, day_type: "weekday", category_id: null, time_mode: "fixed", fixed_time: at, relative_to: null, offset_minutes: 0, active: true, active_from: null, active_until: null, note: "", room: "", sort_order: 1 }) as never;
const data = (announcements: unknown[] = []): BoardData => ({
  settings: null, categories: [], overrides: [], announcements: announcements as never,
  minyanim: [minyan("1", "shacharit", "שחרית א", "06:15:00"), minyan("2", "shacharit", "שחרית ב", "07:15:00"), minyan("3", "arvit", "מנחה ערבית צמוד", "16:20:00")],
  shiurim: [{ id: "s", title: "דף יומי", teacher: "", time_text: "14:15", active: true, sort_order: 1, day_of_week: null, days: null, weekdays: [0, 1, 2, 3, 4], schedule_type: "daily" } as never],
  stale: false, anyLoaded: true, sync: { status: "live", lastSyncedAt: null },
});
const draw = (d: BoardData, at = day) => {
  const base = normalizeTvConfig({ ...structuredClone(DEFAULT_TV_CONFIG), screenLayout: "composition" });
  const zmanim = zmanimFor(at, null);
  const slides = buildSlides(d, base, at, zmanim);
  const config = boardConfig(base, { deviceClass: "tv", now: at, settings: null, slideId: slides[0].id });
  return render(<TvBoard data={d} config={config} now={at} zmanim={zmanim} slides={slides} index={0} cycle={0} progress={0} paused={false} />).container;
};

describe("the kit of the tenth of Tevet", () => {
  it("is among the fasts' kits, with its picture and thumbnail, and worn that day by a board that chose no other", () => {
    const kit = ROOM_DESIGNS.find((d) => d.id === ASARA_BTEVET_DESIGN)!;
    expect(catalogCategory(kit)).toBe("צומות");
    expect(catalogCategory({ id: "cal:asara_btevet", name: "עשרה בטבת" })).toBe("צומות");
    expect(existsSync("public/new-shul-assets/room-asara-btevet.webp")).toBe(true);
    expect(existsSync(`public/new-shul-assets/thumbs/${kit.id}.webp`)).toBe(true);
    expect(readOccasions(normalizeTvConfig({})).find((o) => o.id === "cal:asara_btevet")!.design).toBe(ASARA_BTEVET_DESIGN);
  });

  it("works out the fast's start and end; a time the gabbai wrote stands in their place", () => {
    const z = zmanimFor(day, null);
    expect(fastTimes(day, z).map((l) => [l.label, l.times[0].time])).toEqual([["תחילת הצום", formatTime(z.alot)], ["סיום הצום", formatTime(z.tzeit)]]);
    const own = fastTimes(day, z, [{ kind: "time", label: "פתיחת הצום", value: "16:53" }]);
    expect(own[1]).toEqual({ label: "פתיחת הצום", times: [{ time: "16:53" }] });
    expect(fastTimes(new Date("2026-12-21T12:00:00+02:00"), z)).toEqual([]);
  });

  it("lists each prayer once with all its times, and a prayer said once by its own name", () => {
    const box = draw(data()).querySelector<HTMLElement>('[data-content-binding="prayers"]')!;
    expect([...box.children].map((l) => [l.children[0].textContent, [...l.querySelectorAll("b")].map((b) => b.textContent)])).toEqual([
      ["שחרית", ["06:15", "07:15"]],
      ["מנחה ערבית צמוד", ["16:20"]],
    ]);
    expect(box.querySelector("[data-next]")!.textContent).toBe("16:20");
    // And the time, on its plaque.
    expect(box.ownerDocument.querySelector('[data-content-binding="clock"]')!.textContent).toBe("12:40");
  });

  it("on the evening before, after a Shabbat with no prayers listed, already lists the fast's own", () => {
    const own = { id: "c", name: "עשרה בטבת", system_key: "event:asara_btevet", active: true, visible_from: null, visible_until: null, subcategories: [], sort_order: 1, display_mode: "tabs" };
    const d = data();
    const evening = draw({ ...d, categories: [own] as never, minyanim: d.minyanim!.map((m) => ({ ...m, category_id: "c", day_type: "custom" })) }, new Date("2026-12-19T19:00:00+02:00"));
    const box = evening.querySelector<HTMLElement>('[data-content-binding="prayers"]')!;
    expect(box.textContent).toContain("16:20");
    // Tomorrow's, so none of them is over: the first of them is next, as on Friday night (18.12.2026).
    const times = [...box.querySelectorAll("b")].map((b) => b.textContent!).filter((t) => /^\d{2}:\d{2}$/.test(t)).sort();
    expect(box.querySelector("[data-next]")?.textContent).toBe(times[0]);
  });

  it("shows the shiurim while there are no notices, and the notices in turns when there are - the heading with them", () => {
    const seen = (d: BoardData) => {
      const out = new Set<string>();
      for (let s = 0; s < 120; s += 5) {
        const c = draw(d, new Date(day.getTime() + s * 1000));
        const has = (b: string) => Boolean(c.querySelector(`[data-content-binding="${b}"]`));
        out.add(`${has("announcements") ? "notices" : ""}${has("lessons") ? "lessons" : ""}|${c.textContent!.includes("הודעות הקהילה") ? "הודעות" : ""}${c.textContent!.includes("שיעורי תורה") ? "שיעורים" : ""}`);
        cleanup();
      }
      return [...out].sort();
    };
    expect(seen(data())).toEqual(["lessons|שיעורים"]);
    expect(seen(data([{ id: "n", title: "קידוש", body: "בשבת", expires_at: null }]))).toEqual(["lessons|שיעורים", "notices|הודעות"]);
  });
});
