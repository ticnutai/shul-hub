import { HDate, months } from "@hebcal/core";
import { civilHDate } from "@/lib/jewishDay";

/**
 * How many of Chanukah's candles stand lit on the board's menorah (the
 * "chanukiah" part): through the day, the number lit the evening before;
 * from sunset, one more - the gabbai, 7.12.2026: "until sunset three candles
 * and the shamash, from sunset another one". `prayerDate` is the board's
 * coming day from sunset (hebrewDay.ts), so the count turns with it. Out of
 * Chanukah, and once the eighth day's sun has set: none, the menorah unlit.
 */
export function chanukahCandles(prayerDate: Date): number {
  const hd = civilHDate(prayerDate);
  const day = hd.deltaDays(new HDate(25, months.KISLEV, hd.getFullYear())) + 1;
  return day >= 1 && day <= 8 ? day : 0;
}

/**
 * Which of the eight are lit, from the viewer's left: the candles stand from
 * the right, a new one each night on the left of the last - so on the n-th
 * night the n on the right.
 */
export function litCandles(count: number): boolean[] {
  return Array.from({ length: 8 }, (_, i) => i >= 8 - count);
}

const NIGHTS = ['ראשון', 'שני', 'שלישי', 'רביעי', 'חמישי', 'שישי', 'שביעי', 'שמיני'];
/** The night's name under the menorah: "נר רביעי"; out of Chanukah, the greeting. */
export function chanukahNightName(count: number): string {
  return count >= 1 && count <= 8 ? `נר ${NIGHTS[count - 1]}` : 'חנוכה שמח';
}
