import { existsSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { BUILTIN_DESIGNS } from "./designs";
import { catalogCategory } from "./catalogCategories";

/**
 * The four Chanukah rooms (roomDesigns.ts): in every synagogue's library,
 * under חנוכה, each with its painting and its picture in the library, and
 * each saying what the prayer adds - "על הניסים · הלל שלם" comes from there.
 */
const IDS = ["hanukkahvelvet", "hanukkahstone", "hanukkahnight", "hanukkahcandles"];

describe("the Chanukah rooms", () => {
  const rooms = IDS.map((id) => BUILTIN_DESIGNS.find((d) => d.id === `d_room_${id}`));

  it("are in the library of every board, under חנוכה", () => {
    for (const d of rooms) {
      expect(d).toBeDefined();
      expect(catalogCategory(d!)).toBe("חנוכה");
    }
  });

  it("have their painting and their picture in the library", () => {
    for (const d of rooms) {
      const picture = d!.values.elements!.find((e) => e.kind === "image")!.image;
      expect(existsSync(`public${picture}`)).toBe(true);
      expect(existsSync(`public/new-shul-assets/thumbs/${d!.id}.webp`)).toBe(true);
    }
  });

  it("show the prayers, the shiurim, the day and what the prayer adds, in lines of their own", () => {
    for (const d of rooms) {
      const bindings = d!.values.elements!.map((e) => e.binding).filter(Boolean);
      for (const b of ["prayers", "lessons", "title", "clock", "date", "occasion", "seasonal", "parasha", "dafYomi"]) expect(bindings).toContain(b);
      expect(d!.values.elements!.find((e) => e.binding === "seasonal")!.wrap).toBe(true);
    }
  });
});
