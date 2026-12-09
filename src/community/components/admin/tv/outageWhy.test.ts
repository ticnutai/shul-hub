/**
 * Why a screen was dark, as the admin's outage list says it from the box's own journal.
 *
 * The order matters more than any single rule: a box that lost its power also "slept" and "lost its
 * network" on the way, and the list must name the power, not the symptoms. And a box that wrote nothing
 * must never read as "all was well".
 */
import { describe, expect, it } from "vitest";

import { outageWhy } from "./outageWhy";
import type { TvEvent } from "./tvAdminData";

const T0 = Date.UTC(2026, 11, 9, 12, 31, 0);
const min = 60_000;
const at = (offsetMin: number) => new Date(T0 + offsetMin * min).toISOString();

let nextId = 1;
const line = (kind: string, offsetMin: number, over: Partial<TvEvent> = {}, details: Record<string, unknown> = {}): TvEvent => ({
  id: nextId++,
  device_id: "d1",
  occurred_at: at(offsetMin),
  received_at: at(offsetMin),
  level: "warn",
  kind,
  message: "",
  details: { source: "box", ...details },
  ...over,
});

// An outage of the page from 14:31 to 03:47 (13 hours and 16 minutes).
const outage = { deviceId: "d1", from: new Date(T0), to: new Date(T0 + 796 * min) };
const NOW = T0 + 900 * min;

describe("why the board was dark", () => {
  it("names a power cut first, even when the box also slept and lost its network", () => {
    const lines = [
      line("box-sleep", 1),
      line("box-net-link", 2),
      line("box-gap", 0, {}, { verdict: "power" }),
    ];
    const why = outageWhy(outage, lines, NOW);
    expect(why.text).toBe("הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)");
    expect(why.evidence).toBe("box-gap");
    expect(why.guessed).toBe(false);
  });

  it("says a restart, with the reason the box's system gave when it gave one", () => {
    const lines = [
      line("box-gap", 0, {}, { verdict: "reboot" }),
      line("box-start", 780, { level: "info" }, { bootReasonHe: "הפעלה מחדש שהתבקשה" }),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("הקופסה הופעלה מחדש (סיבת ההדלקה: הפעלה מחדש שהתבקשה)");
  });

  it("leaves out a boot reason the box's system did not give", () => {
    const lines = [
      line("box-gap", 0, {}, { verdict: "reboot" }),
      line("box-start", 779, { level: "info" }, { bootReasonHe: "סיבה שהמערכת לא פירטה" }),
      line("box-start", 780, { level: "info" }, { bootReasonHe: "הדלקה אחרי שהחשמל חזר" }),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("הקופסה הופעלה מחדש (סיבת ההדלקה: הדלקה אחרי שהחשמל חזר)");
    expect(outageWhy(outage, lines.slice(0, 2), NOW).text).toBe("הקופסה הופעלה מחדש");
  });

  it("does not put a power cut at the last sign of life of a box that was asleep", () => {
    const asleep = [line("box-gap", 0, {}, { verdict: "power", offKnown: false, lastAlive: "asleep" })];
    expect(outageWhy(outage, asleep, NOW).text).toBe("הקופסה ישנה, ובמהלך השינה כבתה בלי כיבוי מסודר (כנראה הפסקת חשמל)");
    const stopped = [line("box-gap", 0, {}, { verdict: "power", offKnown: false, lastAlive: "appStopped" })];
    expect(outageWhy(outage, stopped, NOW).text).toBe("האפליקציה הפסיקה לפעול, ואחר כך הקופסה כבתה בלי כיבוי מסודר (כנראה הפסקת חשמל)");
  });

  it("says why the app closed, in the words the box wrote", () => {
    const lines = [line("box-exit", 10, { level: "error" }, { reasonHe: "נגמר הזיכרון בקופסה והמערכת סגרה את האפליקציה", main: true })];
    expect(outageWhy(outage, lines, NOW).text).toBe("נגמר הזיכרון בקופסה והמערכת סגרה את האפליקציה");
  });

  it("does not say the app closed when only the board's page part did", () => {
    const part = line("box-exit", 10, {}, { reasonHe: "נגמר הזיכרון בקופסה", main: false });
    expect(outageWhy(outage, [part], NOW).text).toBe("הדף של הלוח נסגר: נגמר הזיכרון בקופסה");
    // A line from before the box said so: the part's process has a name of its own.
    const old = line("box-exit", 10, {}, { reasonHe: "נגמר הזיכרון בקופסה", processName: "com.ticnutai.bsr3synagogue.tv:sandboxed_process0" });
    expect(outageWhy(outage, [old], NOW).text).toBe("הדף של הלוח נסגר: נגמר הזיכרון בקופסה");
    // The page's own crash line says more.
    expect(outageWhy(outage, [part, line("box-renderer", 11, { level: "error" })], NOW).text).toBe("הדף של הלוח קרס");
  });

  it("does not take an update of the app for the cause", () => {
    const lines = [line("box-exit", 10, { level: "info" }, { reasonHe: "האפליקציה עודכנה" }), line("box-renderer", 12, { level: "error" })];
    expect(outageWhy(outage, lines, NOW).text).toBe("הדף של הלוח קרס");
  });

  it("puts the sleep, its reason, the processor and the low power standby together", () => {
    const lines = [
      line("box-sleep-reason", 0, {}, { reasonHe: "הטלוויזיה כבתה ושלחה לקופסה פקודת כיבוי דרך כבל המסך", lps: true }),
      line("box-cpu-sleep", 4, {}, { held: true }),
      line("box-net-blocked", 5),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe(
      "הקופסה נרדמה (הטלוויזיה כבתה ושלחה לקופסה פקודת כיבוי דרך כבל המסך); המעבד הושבת למרות בקשת האפליקציה; המתנה חסכונית דלוקה",
    );
  });

  it("names a blocked network before a missing one", () => {
    const lines = [line("box-net-link", 3), line("box-net-blocked", 2)];
    expect(outageWhy(outage, lines, NOW).text).toBe("מערכת הקופסה חסמה את האינטרנט לאפליקציה");
  });

  it("does not count a recovery line as a cause", () => {
    const lines = [line("box-net-link", 3, { level: "info" }), line("box-net-internet", 4)];
    expect(outageWhy(outage, lines, NOW).text).toBe("אין אינטרנט בכבל");
  });

  it("does not blame the Wi-Fi kept as a spare while the board was on the cable", () => {
    const lines = [
      line("box-net-way", -600, { level: "info" }, { underlying: "E" }),
      line("box-net-link", 2, {}, { link: "W", up: false }),
      line("box-net-internet", 3, {}, { link: "W" }),
      line("box-net-server", 4),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("יש אינטרנט אבל השרת לא ענה");
  });

  it("names the Wi-Fi when the board was on it", () => {
    const lines = [line("box-net-way", -600, { level: "warn" }, { underlying: "W" }), line("box-net-internet", 3, {}, { link: "W" })];
    expect(outageWhy(outage, lines, NOW).text).toBe("אין אינטרנט ברשת האלחוטית");
    const gone = [line("box-net-way", -600, { level: "warn" }, { underlying: "W" }), line("box-net-link", 3, {}, { link: "W" })];
    expect(outageWhy(outage, gone, NOW).text).toBe("הרשת האלחוטית התנתקה");
  });

  it("says the server did not answer when the box had internet", () => {
    expect(outageWhy(outage, [line("box-net-server", 1)], NOW).text).toBe("יש אינטרנט אבל השרת לא ענה");
  });

  it("says 'probably' for a cause found only in the 5 minutes around the outage", () => {
    const why = outageWhy(outage, [line("box-net-link", -3)], NOW);
    expect(why.text).toBe("כנראה כבל הרשת התנתק או שהנתב כבה");
    expect(why.guessed).toBe(true);
  });

  it("ignores lines outside the window and of other screens", () => {
    const lines = [line("box-gap", -30, {}, { verdict: "power" }), line("box-gap", 5, { device_id: "d2" }, { verdict: "power" })];
    expect(outageWhy(outage, lines, NOW).text).toBe("לא ידוע: הקופסה לא רשמה דבר בזמן הזה");
  });

  it("blames the page itself when the box went on writing ordinary lines", () => {
    const lines = [line("box-start", 100, { level: "info" })];
    const why = outageWhy(outage, lines, NOW);
    expect(why.text).toBe("כנראה הלוח עצמו נתקע או הוסתר (הקופסה פעלה)");
    expect(why.guessed).toBe(true);
  });

  it("never says all was well when the box wrote nothing", () => {
    const why = outageWhy(outage, [line("outage", 10, { details: {} })], NOW);
    expect(why.text).toBe("לא ידוע: הקופסה לא רשמה דבר בזמן הזה");
    expect(why.evidence).toBeNull();
  });

  it("reads an outage still going on up to now", () => {
    const ongoing = { deviceId: "d1", from: new Date(T0), to: null };
    expect(outageWhy(ongoing, [line("box-sleep", 895)], NOW).text).toBe("הקופסה נרדמה");
  });
});
