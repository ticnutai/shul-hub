import { describe, expect, it } from "vitest";
import { chanukahCandles, chanukahNightName, litCandles } from "./chanukiah";
import { hebrewDayAt } from "./hebrewDay";

// Israel, winter time (UTC+2). Chanukah 5787: the first candle on the evening of Friday 4.12.2026.
const at = (iso: string) => new Date(iso);
const day = (d: string) => ({ sunset: at(`${d}T14:38:00Z`), tzeit: at(`${d}T14:55:00Z`) });
const candles = (iso: string, d: string) => chanukahCandles(hebrewDayAt(at(iso), day(d)).prayerDate);

describe("the menorah's candles on the board", () => {
  it("three and the shamash through Monday 7.12 (כ״ז כסלו), four from its sunset", () => {
    expect(candles("2026-12-07T10:00:00Z", "2026-12-07")).toBe(3);
    expect(candles("2026-12-07T14:37:00Z", "2026-12-07")).toBe(3);
    expect(candles("2026-12-07T14:38:00Z", "2026-12-07")).toBe(4);
    expect(candles("2026-12-07T20:00:00Z", "2026-12-07")).toBe(4);
  });

  it("none before the first evening; one from its sunset", () => {
    expect(candles("2026-12-04T10:00:00Z", "2026-12-04")).toBe(0);
    expect(candles("2026-12-04T15:00:00Z", "2026-12-04")).toBe(1);
    expect(candles("2026-12-05T10:00:00Z", "2026-12-05")).toBe(1);
  });

  it("eight through the last day (Saturday 12.12), none once its sun has set", () => {
    expect(candles("2026-12-11T15:00:00Z", "2026-12-11")).toBe(8);
    expect(candles("2026-12-12T10:00:00Z", "2026-12-12")).toBe(8);
    expect(candles("2026-12-12T15:00:00Z", "2026-12-12")).toBe(0);
  });

  it("the lit ones stand on the right, a new one each night on the left of them", () => {
    expect(litCandles(1)).toEqual([false, false, false, false, false, false, false, true]);
    expect(litCandles(3)).toEqual([false, false, false, false, false, true, true, true]);
    expect(litCandles(0).some(Boolean)).toBe(false);
    expect(litCandles(8).every(Boolean)).toBe(true);
  });

  it("names the night under the menorah, and greets out of Chanukah", () => {
    expect(chanukahNightName(3)).toBe("נר שלישי");
    expect(chanukahNightName(candles("2026-12-07T15:00:00Z", "2026-12-07"))).toBe("נר רביעי");
    expect(chanukahNightName(8)).toBe("נר שמיני");
    expect(chanukahNightName(0)).toBe("חנוכה שמח");
  });
});