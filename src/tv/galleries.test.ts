import { describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";
import { createElement } from "react";
import { GalleryStage } from "./GalleryStage";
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

  it("a screen for weekdays is off on Shabbat even when the board shows no Shabbat card; one for every day stays", () => {
    const weekdays = { ...newGallery("חול"), pictures: pics(3) };
    const always = { ...newGallery("תמיד"), pictures: pics(3), days: "all" as const };
    const base = structuredClone(DEFAULT_TV_CONFIG);
    const config = normalizeTvConfig({ ...base, shabbat: { ...base.shabbat, enabled: false }, galleries: [weekdays, always] });
    const data = { minyanim: [], categories: [], announcements: [], shiurim: [], settings: null, overrides: [], anyLoaded: true, sync: { status: "live" } } as unknown as BoardData;
    const on = (at: string) => buildSlides(data, config, new Date(at), {} as never).filter((s) => s.kind === "gallery").map((s) => s.id);
    // Shabbat noon: no Shabbat card on this board, and still Shabbat.
    expect(on("2026-12-12T12:00:00+02:00")).toEqual([`gallery:${always.id}`]);
    // A Tuesday: both.
    expect(on("2026-12-08T10:00:00+02:00")).toEqual([`gallery:${weekdays.id}`, `gallery:${always.id}`]);
  });

  it("a scattered collage of three or four pictures reaches the lower half of the board too", () => {
    for (const n of [3, 4, 5]) {
      const g = { ...newGallery("x"), layout: "scatter" as const, pictures: pics(n) };
      const { container, unmount } = render(createElement(GalleryStage, { gallery: g }));
      const tops = [...container.querySelectorAll<HTMLElement>(".tv-gallery-cell")].map((el) => parseFloat(el.style.top));
      expect(tops).toHaveLength(n);
      expect(Math.max(...tops)).toBeGreaterThanOrEqual(40);
      expect(Math.min(...tops)).toBeLessThan(15);
      unmount();
    }
  });

  it("held and let go, the collage on show has only the rest of its time, as the board's turn does", () => {
    vi.useFakeTimers();
    try {
      const g = { ...newGallery("x"), layout: "four" as const, seconds: 8, pictures: pics(12) };
      const shown = (c: HTMLElement) => c.querySelector("img.tv-gallery-img")?.getAttribute("src");
      const { container, rerender } = render(createElement(GalleryStage, { gallery: g }));
      expect(shown(container)).toBe(url(1));
      act(() => void vi.advanceTimersByTime(15_000));
      expect(shown(container)).toBe(url(5));
      // Held 7 seconds into the second collage: it stays as long as the hold lasts.
      rerender(createElement(GalleryStage, { gallery: g, paused: true }));
      act(() => void vi.advanceTimersByTime(60_000));
      expect(shown(container)).toBe(url(5));
      // Let go: one second left of it, then the third, which has its full eight.
      rerender(createElement(GalleryStage, { gallery: g, paused: false }));
      act(() => void vi.advanceTimersByTime(1_000));
      expect(shown(container)).toBe(url(9));
      act(() => void vi.advanceTimersByTime(7_900));
      expect(shown(container)).toBe(url(9));
    } finally {
      vi.useRealTimers();
    }
  });
});
