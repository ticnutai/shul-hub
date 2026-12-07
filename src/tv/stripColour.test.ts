import { describe, expect, it } from "vitest";
import { baseColour } from "./stripColour";

const px = (...cols: [number, number, number][]) => new Uint8ClampedArray(cols.flatMap(([r, g, b]) => [r, g, b, 255]));

describe("the strip's ground, from the foot of the page's picture", () => {
  it("is the stuff it is made of, not the gold laid on it", () => {
    const velvet: [number, number, number] = [92, 12, 20];
    const gold: [number, number, number] = [230, 190, 90];
    const shadow: [number, number, number] = [10, 2, 3];
    const foot = px(...Array(14).fill(velvet), ...Array(4).fill(gold), ...Array(2).fill(shadow));
    expect(baseColour(foot)).toEqual(velvet);
  });

  it("a picture not to be read gives none", () => {
    expect(baseColour(new Uint8ClampedArray([0, 0, 0, 0]))).toBeNull();
  });
});
