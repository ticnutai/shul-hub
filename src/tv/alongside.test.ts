import { describe, expect, it } from "vitest";
import { DEFAULT_TV_CONFIG, normalizeTvConfig, type TvConfig } from "./config";
import { allowedBoardPages, boardPageChoices } from "./alongside";
import { readOccasions, type Occasion, type OccasionPage } from "./occasions";
import { pageAt } from "./partPages";

const page = (o: Partial<Occasion>): OccasionPage => ({
  main: { occasion: { ...readOccasions(DEFAULT_TV_CONFIG).find((x) => x.id === "cal:chanukah")!, ...o }, date: new Date() },
  with: [],
});

describe("what shows while an occasion is on", () => {
  it("by default, the occasion's page alone", () => {
    const chanukah = readOccasions(DEFAULT_TV_CONFIG).find((o) => o.id === "cal:chanukah")!;
    expect(chanukah.display).toBe("hold");
  });

  it("taking turns: all the board's pages, or those ticked", () => {
    expect(allowedBoardPages([page({ display: "turns" })])).toBeNull();
    expect([...allowedBoardPages([page({ display: "turns", alongside: ["p2"] })])!]).toEqual(["p2"]);
    // An occasion that holds the board chooses nothing beside it.
    expect(allowedBoardPages([page({ display: "hold", alongside: ["p2"] })])).toBeNull();
  });

  it("is kept through storage", () => {
    const base = structuredClone(DEFAULT_TV_CONFIG);
    const occasions = readOccasions(base).map((o) => (o.id === "cal:chanukah" ? { ...o, display: "turns" as const, alongside: ["page2", "bad id!"] } : o));
    const read = readOccasions(normalizeTvConfig(JSON.parse(JSON.stringify({ ...base, occasions }))));
    expect(read.find((o) => o.id === "cal:chanukah")?.alongside).toEqual(["page2"]);
  });

  it("a board of parts turns only the pages chosen", () => {
    const c = { ...structuredClone(DEFAULT_TV_CONFIG), screenLayout: "composition", partPages: [
      { id: "a", name: "תפילות", seconds: 10 }, { id: "b", name: "הודעות", seconds: 10 }, { id: "c", name: "שיעורים", seconds: 10 },
    ] } as unknown as TvConfig;
    expect(boardPageChoices(c).map((x) => x.name)).toEqual(["תפילות", "הודעות", "שיעורים"]);
    const seen = new Set(Array.from({ length: 60 }, (_, s) => pageAt(c, new Date(s * 1000), new Set(["a", "c"]))));
    expect([...seen].sort()).toEqual([0, 2]);
    expect(new Set(Array.from({ length: 30 }, (_, s) => pageAt(c, new Date(s * 1000)))).size).toBe(3);
  });
});
