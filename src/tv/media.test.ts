import { describe, expect, it } from "vitest";
import { isVideo, stillPictures } from "./media";

describe("short films among an occasion's pictures", () => {
  it("are known by their address", () => {
    expect(isVideo("https://x.test/community-video/tv/a.mp4")).toBe(true);
    expect(isVideo("https://x.test/a.WEBM?t=1")).toBe(true);
    expect(isVideo("https://x.test/a.jpg")).toBe(false);
    expect(isVideo("style:3")).toBe(false);
  });

  it("are left out where only a picture can stand (the card's background)", () => {
    expect(stillPictures(["https://x.test/a.jpg", "https://x.test/b.mp4", "art:classic"])).toEqual(["https://x.test/a.jpg", "art:classic"]);
  });
});
