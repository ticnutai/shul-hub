import { describe, expect, it } from "vitest";
import { lineFloor } from "./useFitLine";

describe("how far a line may be made smaller", () => {
  it("goes on below the share for large letters, down to what is still read from afar", () => {
    expect(lineFloor(8, 0.35) * 8).toBeCloseTo(1.8);
    expect(lineFloor(8) * 8).toBeCloseTo(1.8);
  });
  it("keeps the share for small letters", () => {
    expect(lineFloor(2.8)).toBe(0.45);
    expect(lineFloor(2.8, 0.35)).toBe(0.35);
  });
});
