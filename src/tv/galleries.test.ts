import { describe, expect, it } from "vitest";
import { galleryGroups, galleryHoldSeconds, galleryLayout, newGallery, normalizeGalleries } from "./galleries";
import { DEFAULT_TV_CONFIG, normalizeTvConfig } from "./config";
import { buildSlides, type BoardData } from "./useBoardData";

const url = (n: number) => `https://example.com/storage/v1/object/public/community-media/tv/${n}.jpg`;
const pics = (n: number) => Array.from({ length: n }, (_, i) => ({ url: url(i + 1) }));

describe("screens of pictures", () => {
  it("kept as saved; a bad picture, frame or collage dropped for the default", () => {
    const [g] = normalizeGalleries([{ id: "g_abcd1", name: "חנוכה", pictures: [url(1), { url: "javascript:x" }, { url: url(2), caption: "נר", fit: "cover", focus: "top" }], layout: "nine", frame: "gold", seconds: 500 }]);
    expect(g.pictures).toEqual([{ url: url(1) }, { url: url(2), caption: "נר", fit: "cover", focus: "top" }]);
    expect(g.layout).toBe("one");
    expect(g.frame).toBe("gold");
    expect(g.seconds).toBe(120);
    expect(normalizeTvConfig({}).galleries).toEqual([]);
  });

  it("a collage never has an empty place: fewer pictures, a smaller collage; the last turn filled from the first", () => {
    expect(galleryLayout({ layout: "six", pictures: pics(5) })).toBe("mosaic");
    expect(galleryLayout({ layout: "four", pictures: pics(2) })).toBe("two");
    expect(galleryLayout({ layout: "scatter", pictures: pics(3) })).toBe("scatter");
    const groups = galleryGroups({ layout: "four", pictures: pics(6) });
    expect(groups.map((g) => g.map((p) => p.url))).toEqual([[url(1), url(2), url(3), url(4)], [url(5), url(6), url(1), url(2)]]);
    expect(galleryHoldSeconds({ ...newGallery("x"), layout: "four", seconds: 8, pictures: pics(6) })).toBe(16);
  });

  it("each screen on, with pictures, takes a turn of its own on the board", () => {
    const on = { ...newGallery("חנוכה"), pictures: pics(3) };
    const off = { ...newGallery("כבוי"), pictures: pics(2), enabled: false };
    const empty = newGallery("ריק");
    const config = normalizeTvConfig({ ...structuredClone(DEFAULT_TV_CONFIG), galleries: [on, off, empty] });
    const data = { minyanim: [], categories: [], announcements: [], shiurim: [], settings: null, overrides: [], anyLoaded: true, sync: { status: "live" } } as unknown as BoardData;
    const slides = buildSlides(data, config, new Date("2026-12-08T10:00:00+02:00"), {} as never);
    const galleries = slides.filter((s) => s.kind === "gallery");
    expect(galleries.map((s) => s.id)).toEqual([`gallery:${on.id}`]);
    expect(galleries[0].seconds).toBe(24);
  });
});
