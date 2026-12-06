import { describe, expect, it } from "vitest";
import { pictureGroups, type PictureSize } from "./pictureGroups";

/** The Chanukah gallery's frame: 62.8% x 51% of a 16:9 board. */
const FRAME = (62.8 * 16) / (51 * 9);
const up = (n: number): PictureSize => ({ src: `up${n}`, ratio: 1081 / 1920 });
const wide = (n: number): PictureSize => ({ src: `wide${n}`, ratio: 1920 / 1081 });
const ids = (g: PictureSize[][]) => g.map((x) => x.map((p) => p.src));

describe("the occasion's pictures in the frame", () => {
  it("a wide photo alone; four upright ones side by side", () => {
    expect(ids(pictureGroups([wide(1), up(1), up(2), up(3), up(4)], FRAME))).toEqual([["wide1"], ["up1", "up2", "up3", "up4"]]);
  });

  it("an upright one left over is joined by the first uprights, not left alone in the wide frame", () => {
    expect(ids(pictureGroups([up(1), up(2), up(3), up(4), up(5)], FRAME))).toEqual([
      ["up1", "up2", "up3", "up4"],
      ["up5", "up1", "up2", "up3"],
    ]);
  });

  it("a wide photo between uprights breaks the row; few uprights stay together as they are", () => {
    expect(ids(pictureGroups([up(1), up(2), wide(1), up(3)], FRAME))).toEqual([["up1", "up2"], ["wide1"], ["up3", "up1", "up2"]]);
    expect(ids(pictureGroups([up(1), up(2)], FRAME))).toEqual([["up1", "up2"]]);
  });

  it("a short film is always alone in the frame, and breaks a row of uprights", () => {
    const film: PictureSize = { src: "https://x.test/a.mp4", ratio: 16 / 9, video: true };
    expect(ids(pictureGroups([up(1), film, up(2)], FRAME))).toEqual([["up1"], ["https://x.test/a.mp4"], ["up2", "up1"]]);
    // Even a film taken upright.
    expect(ids(pictureGroups([{ ...film, ratio: 9 / 16 }, up(1), up(2)], FRAME))).toEqual([["https://x.test/a.mp4"], ["up1", "up2"]]);
  });

  it("a picture not yet measured is shown alone", () => {
    expect(ids(pictureGroups([{ src: "x", ratio: null }, up(1)], FRAME))).toEqual([["x"], ["up1"]]);
  });
});
