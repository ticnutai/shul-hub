import { describe, expect, it } from "vitest";
import { DEFAULT_TV_CONFIG, normalizeTvConfig, type TvConfig } from "./config";
import { BUILTIN_DESIGNS } from "./designs";
import { wearForOccasion } from "./occasionDesign";
import { readOccasions } from "./occasions";
import { remoteKitsNow, remoteWearChanges } from "./remoteKits";

/**
 * The remote's kits (remoteKits.ts): on a day of its own, that day's; on an
 * ordinary day, the five starred - and what choosing one writes.
 */
const board = (over: Partial<TvConfig> = {}): TvConfig => normalizeTvConfig(JSON.parse(JSON.stringify({ ...DEFAULT_TV_CONFIG, ...over })));
const chanukah = (c: TvConfig) => readOccasions(c).find((o) => o.id === "cal:chanukah")!;
const kit = (id: string) => BUILTIN_DESIGNS.find((d) => d.id === id)!;

describe("the kits on the remote", () => {
  it("on Chanukah: the Chanukah kits, and the one worn marked", () => {
    let c = board();
    c = wearForOccasion(c, "cal:chanukah", kit("d_room_hanukkahvelvet"));
    const now = remoteKitsNow(c, chanukah(c), []);
    const ids = now.kits.map((k) => k.id);
    for (const id of ["d_room_hanukkahvelvet", "d_room_hanukkahstone", "d_room_hanukkahnight", "d_room_hanukkahcandles"]) expect(ids).toContain(id);
    // Only Chanukah's: no Shabbat or Rosh Chodesh kit among them.
    expect(ids.every((id) => !/shabbat|room_woodarches|premium_rc/.test(id))).toBe(true);
    // The board's own copy is known by the kit it was made from.
    expect(now.current).toBe("d_room_hanukkahvelvet");
    expect(now.kits[0].thumb).toBe(`/new-shul-assets/thumbs/${now.kits[0].id}.webp`);
  });

  it("choosing one on Chanukah makes it Chanukah's kit, and writes only the designs and the occasions", () => {
    const c = board();
    const changes = remoteWearChanges(c, chanukah(c), kit("d_room_hanukkahstone"));
    expect(Object.keys(changes).sort()).toEqual(["designs", "occasions"]);
    const after = normalizeTvConfig({ ...c, ...changes });
    const worn = after.designs.find((d) => d.id === chanukah(after).design);
    expect(worn?.from).toBe("d_room_hanukkahstone");
  });

  it("on an ordinary day: the five starred, in order", () => {
    const starred = ["d_room_woodarches", "d_room_hanukkahnight", "d_room_jerusalemstone", "d_room_stonelight", "d_room_walnutwall"];
    const c = board({ remoteFavorites: [...starred, "d_room_navyvelvet"] } as Partial<TvConfig>);
    expect(c.remoteFavorites).toHaveLength(5);
    expect(remoteKitsNow(c, null, []).kits.map((k) => k.id)).toEqual(starred);
  });

  it("chosen on an ordinary day, the whole board wears it, and it is marked as chosen", () => {
    const c = board({ remoteFavorites: ["d_room_woodarches"] } as Partial<TvConfig>);
    const changes = remoteWearChanges(c, null, kit("d_room_woodarches"));
    expect(changes.remoteBoardKit).toBe("d_room_woodarches");
    expect(Array.isArray(changes.elements)).toBe(true);
    const after = normalizeTvConfig({ ...c, ...changes });
    expect(remoteKitsNow(after, null, []).current).toBe("d_room_woodarches");
  });
});
