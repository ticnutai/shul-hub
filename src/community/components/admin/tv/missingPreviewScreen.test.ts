/**
 * The note under the preview when the screen it was sent to is not on it:
 * said only where another time would show it, and not before the data is in.
 */
import { describe, expect, it } from "vitest";

import { DEFAULT_TV_CONFIG, type TvConfig } from "@/tv/config";
import { readScreens } from "@/tv/screens";
import { missingPreviewScreen } from "./TvDesignPanel";

const gallery = (over: Partial<TvConfig["galleries"][number]> = {}) =>
  ({ ...(DEFAULT_TV_CONFIG.galleries[0] ?? {}), id: "g1", name: "תמונות", enabled: true, pictures: [{ id: "p1" }], ...over }) as TvConfig["galleries"][number];
const withGallery = (g?: TvConfig["galleries"][number]): TvConfig => ({ ...DEFAULT_TV_CONFIG, galleries: g ? [g] : [] });

describe("missingPreviewScreen", () => {
  it("waits while the board's data is still loading", () => {
    expect(missingPreviewScreen("gallery:g1", false, withGallery(gallery()), [])).toBe("wait");
    expect(missingPreviewScreen("occasion:o1", false, DEFAULT_TV_CONFIG, [{ id: "o1", enabled: true }])).toBe("wait");
    expect(missingPreviewScreen("nope", false, DEFAULT_TV_CONFIG, [])).toBe("wait");
  });

  it("notes a screen of pictures that is on and has pictures (shown at other times)", () => {
    expect(missingPreviewScreen("gallery:g1", true, withGallery(gallery()), [])).toBe("note");
  });

  it("says nothing of a screen of pictures switched off, deleted or empty", () => {
    expect(missingPreviewScreen("gallery:g1", true, withGallery(gallery({ enabled: false })), [])).toBe("quiet");
    expect(missingPreviewScreen("gallery:g1", true, withGallery(), [])).toBe("quiet");
    expect(missingPreviewScreen("gallery:g1", true, withGallery(gallery({ pictures: [] })), [])).toBe("quiet");
  });

  it("notes an occasion that is on, and says nothing of one off or deleted", () => {
    expect(missingPreviewScreen("occasion:o1", true, DEFAULT_TV_CONFIG, [{ id: "o1", enabled: true }])).toBe("note");
    expect(missingPreviewScreen("occasion:o1", true, DEFAULT_TV_CONFIG, [{ id: "o1", enabled: false }])).toBe("quiet");
    expect(missingPreviewScreen("occasion:o1", true, DEFAULT_TV_CONFIG, [])).toBe("quiet");
  });

  it("says nothing of an occasion on with no screen of its own (only its bar at the foot)", () => {
    expect(missingPreviewScreen("occasion:o1", true, DEFAULT_TV_CONFIG, [{ id: "o1", enabled: true, display: "off" }])).toBe("quiet");
    expect(missingPreviewScreen("occasion:o1", true, DEFAULT_TV_CONFIG, [{ id: "o1", enabled: true, display: "turns" }])).toBe("note");
  });

  it("says nothing of a screen on a board that builds none of its own", () => {
    // Nothing saved in the composer: the editor shows the screens read from the old fields, the board never builds them.
    const id = readScreens(DEFAULT_TV_CONFIG)[0]?.id;
    expect(DEFAULT_TV_CONFIG.screens?.length ?? 0).toBe(0);
    expect(id).toBeTruthy();
    expect(missingPreviewScreen(id as string, true, DEFAULT_TV_CONFIG, [])).toBe("quiet");
    const parts: TvConfig = {
      ...DEFAULT_TV_CONFIG,
      screenLayout: "composition",
      screens: [{ id: "s1", name: "מסך 1", blocks: [{ block: "announcements" }] }] as unknown as TvConfig["screens"],
    };
    expect(missingPreviewScreen("s1", true, parts, [])).toBe("quiet");
  });

  it("says nothing of a composer screen that is gone or holds only the bars", () => {
    const config: TvConfig = {
      ...DEFAULT_TV_CONFIG,
      screens: [
        { id: "s1", name: "מסך 1", blocks: [{ block: "announcements" }] },
        { id: "s2", name: "מסך 2", blocks: [{ block: "clock" }] },
        { id: "s4", name: "מסך 4", blocks: [{ block: "ticker" }, { block: "clock" }] },
        { id: "s5", name: "מסך 5", blocks: [{ block: "custom:gone1" }] },
        { id: "s6", name: "מסך 6", blocks: [{ block: "zmanim" }] },
        { id: "s7", name: "מסך 7", blocks: [{ block: "shabbat" }, { block: "announcements" }] },
      ] as unknown as TvConfig["screens"],
    };
    expect(missingPreviewScreen("s1", true, config, [])).toBe("note");
    expect(missingPreviewScreen("s6", true, config, [])).toBe("note");
    expect(missingPreviewScreen("s3", true, config, [])).toBe("quiet");
    expect(missingPreviewScreen("s2", true, config, [])).toBe("quiet");
    // A running line is not a body: compose() never builds that screen.
    expect(missingPreviewScreen("s4", true, config, [])).toBe("quiet");
    // A box added by hand and since deleted.
    expect(missingPreviewScreen("s5", true, config, [])).toBe("quiet");
    // A screen of Shabbat is an occasion now, never an ordinary screen.
    expect(missingPreviewScreen("s7", true, config, [])).toBe("quiet");
  });
});
