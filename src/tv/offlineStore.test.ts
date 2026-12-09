import { afterEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { boardPictures, keepPicturesOnBox, picturesIn, readFromBox } from "./offlineStore";
import { framePictureUrl } from "./framePictures";
import { backdropUrl } from "./backdrops";
import { useOfflineSnapshot } from "./useOfflineSnapshot";
import { scheduleNightlyRefresh, setWatchdogReport } from "./watchdog";

const cloud = "https://c--98edffe8-prod.lovable.cloud/storage/v1/object/public/community-media/tv/a.jpg";
type Native = { putData: (k: string, v: string) => boolean; getData: (k: string) => string; cachePictures: (json: string) => boolean };
const box = (kept: Record<string, string> = {}) => {
  const native: Native & { kept: Record<string, string>; lists: string[] } = {
    kept,
    lists: [],
    putData: (k, v) => ((kept[k] = v), true),
    getData: (k) => kept[k] ?? "",
    cachePictures: (json) => (native.lists.push(json), true),
  };
  (window as { ShulTvNative?: unknown }).ShulTvNative = native;
  return native;
};

afterEach(() => {
  delete (window as { ShulTvNative?: unknown }).ShulTvNative;
  localStorage.clear();
});

describe("the board with no internet: what is kept on the box itself", () => {
  it("every picture of the design - pages, kits, occasions - and nothing that is not one", () => {
    const pictures = boardPictures(
      {
        backgroundImage: "/new-shul-assets/room-hanukkah-candles-unlit.webp",
        elements: [{ image: "/new-shul-assets/afi-capital-logo-gold.png" }, { image: "", text: "שלום" }],
        designs: [{ values: { elements: [{ image: "/new-shul-assets/room-shabbat-stone.webp" }] } }],
        occasions: [{ pictures: ["art:candles", cloud], uploads: [cloud] }],
        font: "frank",
        link: "https://evil.example.com/x.jpg",
      },
      { logo_url: cloud.replace("a.jpg", "logo.png") },
    );
    expect(pictures).toEqual([
      "/new-shul-assets/afi-capital-logo-gold.png",
      "/new-shul-assets/room-hanukkah-candles-unlit.webp",
      "/new-shul-assets/room-shabbat-stone.webp",
      cloud,
      cloud.replace("a.jpg", "logo.png"),
    ].sort());
  });

  it("a frame or a background named by its id is kept as the file it is drawn from; one built into the app is not", () => {
    // As the board turns them (TvApp): the name into the address it is loaded from.
    const pictures = picturesIn(
      [{
        frameStyle: { image: "frame:kit-gold-acanthus" },
        elements: [{ image: "frame:gold-ornate" }, { image: "frame:no-such-frame" }],
        backgroundImage: "backdrop:sapphire-stone",
        designs: [{ values: { backgroundImage: "backdrop:sky" } }],
      }],
      (v) => backdropUrl(framePictureUrl(v)),
    );
    expect(pictures).toEqual([
      "/new-shul-assets/frame-kit-gold-acanthus.webp",
      "/new-shul-assets/sapphire-modular-background.webp",
    ]);
    // By its name alone, as before, nothing.
    expect(boardPictures({ image: "frame:kit-gold-acanthus" })).toEqual([]);
  });

  it("the list is handed to the box once, and again only when it changes; without the app, nothing happens", () => {
    keepPicturesOnBox(["/new-shul-assets/x.webp"]);
    const native = box();
    keepPicturesOnBox(["/new-shul-assets/a.webp"]);
    keepPicturesOnBox(["/new-shul-assets/a.webp"]);
    keepPicturesOnBox(["/new-shul-assets/a.webp", "/new-shul-assets/b.webp"]);
    expect(native.lists).toHaveLength(2);
    expect(readFromBox("nothing")).toBeNull();
  });

  it("what the page reads is kept on the box too, for the board's other copy", () => {
    const native = box();
    renderHook(() => useOfflineSnapshot("minyanim", [{ id: 1 }]));
    expect(JSON.parse(native.kept["shul-tv-snapshot:minyanim"]).data).toEqual([{ id: 1 }]);
  });

  it("a copy that comes up with no internet shows the newer of its own and the box's", () => {
    // The APK's copy: its own storage holds what it read weeks ago; the box, this morning's.
    localStorage.setItem("shul-tv-snapshot:shiurim", JSON.stringify({ savedAt: 1000, data: ["ישן"] }));
    box({ "shul-tv-snapshot:shiurim": JSON.stringify({ savedAt: 5000, data: ["מהבוקר"] }) });
    const { result } = renderHook(() => useOfflineSnapshot<string[]>("shiurim", undefined));
    expect(result.current.data).toEqual(["מהבוקר"]);
    expect(result.current.isStale).toBe(true);
    // And the other way about: its own is newer, the box's is not taken.
    localStorage.setItem("shul-tv-snapshot:settings", JSON.stringify({ savedAt: 9000, data: "שלי" }));
    box({ "shul-tv-snapshot:settings": JSON.stringify({ savedAt: 5000, data: "של הקופסה" }) });
    expect(renderHook(() => useOfflineSnapshot<string>("settings", undefined)).result.current.data).toBe("שלי");
    // A box that kept rubbish is as a box that kept nothing.
    box({ "shul-tv-snapshot:x": "{not json" });
    expect(renderHook(() => useOfflineSnapshot<string>("x", undefined)).result.current.data).toBeNull();
  });
});

describe("the nightly refresh with no internet", () => {
  const HOUR = 3_600_000;
  const at = (h: number, m: number) => new Date(2026, 11, 10, h, m);

  it("the board that is up stays, says so, and is refreshed once the website answers again", async () => {
    vi.useFakeTimers();
    const reload = vi.fn();
    const report = vi.fn();
    setWatchdogReport(report);
    let reachable = false;
    let up = 20 * HOUR;
    const stop = scheduleNightlyRefresh({ reload, canReload: async () => reachable, now: () => at(3, 40), uptime: () => up, retryMs: 10 * 60_000 });
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    expect(reload).not.toHaveBeenCalled();
    expect(report).toHaveBeenCalledTimes(1);
    // Only the website was asked, and nothing says the box is offline: said as that, not "no internet".
    expect(report).toHaveBeenCalledWith("info", "watchdog", expect.stringContaining("אתר הלוח לא ענה"), expect.anything());
    // A box that knows it has no internet says so.
    (window as { ShulTvNative?: unknown }).ShulTvNative = { online: () => false };
    up += 11 * 60_000;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(report).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenLastCalledWith("info", "watchdog", expect.stringContaining("אין אינטרנט"), expect.anything());
    // The internet is back: asked again after the wait, and this time it reloads.
    reachable = true;
    up += 11 * 60_000;
    await vi.advanceTimersByTimeAsync(2 * 60_000);
    expect(reload).toHaveBeenCalledTimes(1);
    expect(report).toHaveBeenLastCalledWith("info", "watchdog", expect.stringContaining("רענון לילי"), expect.anything());
    stop();
    setWatchdogReport(null);
    vi.useRealTimers();
  });
});
