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
    // The box's own line hedges too: a boot with no orderly shutdown may also be a crash of its system.
    expect(why.text).toBe("כנראה הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)");
    expect(why.evidence).toBe("box-gap");
    expect(why.guessed).toBe(false);
    const cold = [...lines, line("box-start", 780, { level: "info" }, { bootReasonHe: "הדלקה אחרי שהחשמל חזר" })];
    expect(outageWhy(outage, cold, NOW).text).toBe("הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)");
  });

  it("does not call a crash of the box's system a power cut", () => {
    const lines = [
      line("box-gap", 0, {}, { verdict: "power", offKnown: true }),
      line("box-start", 780, { level: "info" }, { bootReasonHe: "קריסה של המערכת" }),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("הקופסה כבתה בלי כיבוי מסודר (סיבת ההדלקה: קריסה של המערכת)");
    // A boot reason from before the gap is another boot's.
    const before = [line("box-start", -2, { level: "info" }, { bootReasonHe: "קריסה של המערכת" }), lines[0]];
    expect(outageWhy(outage, before, NOW).text).toBe("כנראה הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)");
  });

  it("says an orderly shutdown or restart, with the reason the box's system gave when it gave one", () => {
    const lines = [
      line("box-gap", 0, {}, { verdict: "reboot" }),
      line("box-start", 780, { level: "info" }, { bootReasonHe: "הפעלה מחדש שהתבקשה" }),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("הקופסה כובתה או הופעלה מחדש בצורה מסודרת (סיבת ההדלקה: הפעלה מחדש שהתבקשה)");
  });

  it("leaves out a boot reason the box's system did not give", () => {
    const lines = [
      line("box-gap", 0, {}, { verdict: "reboot" }),
      line("box-start", 779, { level: "info" }, { bootReasonHe: "סיבה שהמערכת לא פירטה" }),
      line("box-start", 780, { level: "info" }, { bootReasonHe: "הדלקה אחרי שהחשמל חזר" }),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("הקופסה כובתה או הופעלה מחדש בצורה מסודרת (סיבת ההדלקה: הדלקה אחרי שהחשמל חזר)");
    expect(outageWhy(outage, lines.slice(0, 2), NOW).text).toBe("הקופסה כובתה או הופעלה מחדש בצורה מסודרת");
  });

  it("does not take a restart just after another outage for its cause", () => {
    // The internet fell 14:31-14:51; the box was restarted at 14:54, back at 14:55.
    const short = { deviceId: "d1", from: new Date(T0), to: new Date(T0 + 20 * min) };
    const reboot = line("box-gap", 23, {}, { verdict: "reboot", from: at(23), to: at(24), clockKnown: true });
    const lines = [line("box-net-internet", 5), reboot];
    expect(outageWhy(short, lines, NOW).text).toBe("אין אינטרנט בכבל");
    // Nothing else found: the restart, but only as "probably".
    const alone = outageWhy(short, [reboot], NOW);
    expect(alone.text).toBe("כנראה הקופסה כובתה או הופעלה מחדש בצורה מסודרת");
    expect(alone.guessed).toBe(true);
    const power = line("box-gap", 23, {}, { verdict: "power", offKnown: true, from: at(23), to: at(24), clockKnown: true });
    expect(outageWhy(short, [power], NOW).text).toBe("כנראה הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)");
    // "Probably" is said once, not again inside the power tail.
    const asleep = line("box-gap", 23, {}, { verdict: "power", offKnown: false, lastAlive: "asleep", from: at(23), to: at(24), clockKnown: true });
    expect(outageWhy(short, [asleep], NOW).text).toBe("כנראה הקופסה ישנה, ובמהלך השינה כבתה בלי כיבוי מסודר (הפסקת חשמל)");
    // A gap whose own span meets the outage is said with certainty, though dated before it.
    const longGap = line("box-gap", -4, {}, { verdict: "power", from: at(-4), to: at(10), clockKnown: true });
    expect(outageWhy(short, [line("box-net-internet", 5), longGap], NOW).guessed).toBe(false);
    // The end of a gap read from a clock not set yet is not trusted to reach the outage.
    const unset = line("box-gap", -4, {}, { verdict: "power", from: at(-4), to: at(10), clockKnown: false });
    expect(outageWhy(short, [line("box-net-internet", 5), unset], NOW).text).toBe("אין אינטרנט בכבל");
  });

  it("does not put a power cut at the last sign of life of a box that was asleep", () => {
    const asleep = [line("box-gap", 0, {}, { verdict: "power", offKnown: false, lastAlive: "asleep" })];
    expect(outageWhy(outage, asleep, NOW).text).toBe("הקופסה ישנה, ובמהלך השינה כבתה בלי כיבוי מסודר (כנראה הפסקת חשמל)");
  });

  it("does not call it a power cut when the app had stopped before the box went down", () => {
    // The shutdown's word reaches only a running app: with the app gone first, how the box went off is not known.
    const stopped = [line("box-gap", 0, {}, { verdict: "power", offKnown: false, orderUnknown: true, lastAlive: "appStopped" })];
    expect(outageWhy(outage, stopped, NOW).text).toBe("האפליקציה הפסיקה לפעול, ואחר כך הקופסה כבתה או הופעלה מחדש (לא ידוע אם בצורה מסודרת)");
    const withReason = [...stopped, line("box-start", 780, { level: "info" }, { bootReasonHe: "הפעלה מחדש שהתבקשה" })];
    expect(outageWhy(outage, withReason, NOW).text).toBe(
      "האפליקציה הפסיקה לפעול, ואחר כך הקופסה כבתה או הופעלה מחדש (לא ידוע אם בצורה מסודרת) (סיבת ההדלקה: הפעלה מחדש שהתבקשה)",
    );
    // Found only in the margins: "probably", once.
    const short = { deviceId: "d1", from: new Date(T0), to: new Date(T0 + 20 * min) };
    const near = line("box-gap", 23, {}, { verdict: "power", offKnown: false, orderUnknown: true, from: at(23), to: at(24), clockKnown: true });
    expect(outageWhy(short, [near], NOW).text).toBe("כנראה האפליקציה הפסיקה לפעול, ואחר כך הקופסה כבתה או הופעלה מחדש (לא ידוע אם בצורה מסודרת)");
  });

  it("says a restart or a shutdown the admin sent from the server", () => {
    const restart = [line("box-gap", 0, {}, { verdict: "reboot", asked: "reboot" })];
    expect(outageWhy(outage, restart, NOW).text).toBe("הקופסה הופעלה מחדש בפקודה מרחוק");
    const off = [line("box-gap", 0, {}, { verdict: "reboot", asked: "shutdown" })];
    expect(outageWhy(outage, off, NOW).text).toBe("הקופסה כובתה בפקודה מרחוק");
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

  it("places a line the box held back at the moment the change happened, not when it was written", () => {
    // A 2-minute outage; the Wi-Fi drop was held by the limit and written 8 minutes after it ended.
    const short = { deviceId: "d1", from: new Date(T0), to: new Date(T0 + 2 * min) };
    const lines = [
      line("box-net-way", -600, { level: "info" }, { underlying: "W" }),
      line("box-net-link", 10, {}, { link: "W", linkUp: false, underlying: "W", seenAt: T0 + min }),
    ];
    const why = outageWhy(short, lines, NOW);
    expect(why.text).toContain("הרשת האלחוטית התנתקה");
    expect(why.text).not.toContain("כנראה");
  });

  it("does not count a recovery line as a cause", () => {
    const lines = [line("box-net-link", 3, { level: "info" }), line("box-net-internet", 4)];
    expect(outageWhy(outage, lines, NOW).text).toBe("אין אינטרנט בכבל");
  });

  it("does not blame the Wi-Fi kept as a spare while the board was on the cable", () => {
    const lines = [
      line("box-net-way", -600, { level: "info" }, { underlying: "E" }),
      line("box-net-link", 2, {}, { link: "W", linkUp: false }),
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

  it("names the Wi-Fi of a box on it alone, whose 'which network' line is older than the period", () => {
    const lines = [line("box-net-internet", 3, {}, { link: "W" }), line("box-net-server", 4)];
    expect(outageWhy(outage, lines, NOW).text).toBe("אין אינטרנט ברשת האלחוטית");
    // A box that wrote of its cable in the period: its Wi-Fi is the spare.
    const withCable = [line("box-net-link", -100, { level: "info" }, { link: "E", linkUp: true }), ...lines];
    expect(outageWhy(outage, withCable, NOW).text).toBe("יש אינטרנט אבל השרת לא ענה");
    // A Wi-Fi line's own "E" is the network after the change (a cable with no internet is written too): the
    // "which network" line before it decides - the cable, so the Wi-Fi is the spare.
    const wifiOverCable = [
      line("box-net-way", -600, { level: "info" }, { underlying: "E" }),
      line("box-net-internet", 3, {}, { link: "W", underlying: "E" }),
      line("box-net-server", 4),
    ];
    expect(outageWhy(outage, wifiOverCable, NOW).text).toBe("יש אינטרנט אבל השרת לא ענה");
    // Lines that name no link (the box's address changed, the app and the system disagree) are not the cable.
    const noLink = [
      line("box-net-link", -100, { level: "info" }, { before: "192.168.1.20", now: "192.168.1.21" }),
      line("box-net-internet", -90, { level: "info" }, { appOnline: true, way: "W" }),
      ...lines,
    ];
    expect(outageWhy(outage, noLink, NOW).text).toBe("אין אינטרנט ברשת האלחוטית");
    // The line's own note of the network the board was on comes first.
    const stamped = [line("box-net-way", -600, { level: "info" }, { underlying: "E" }), line("box-net-internet", 3, {}, { link: "W", underlying: "W" })];
    expect(outageWhy(outage, stamped, NOW).text).toBe("אין אינטרנט ברשת האלחוטית");
  });

  it("names the Wi-Fi of a board on it beside a cable with no internet, though its lines say the cable", () => {
    // The box writes the cable whenever one is plugged in: after the Wi-Fi drops, or loses its internet,
    // the network it writes is the dead cable, not the Wi-Fi the board was on.
    const onWifi = line("box-net-way", -600, { level: "warn" }, { underlying: "W" });
    const dropped = [onWifi, line("box-net-link", 3, {}, { link: "W", linkUp: false, underlying: "E" }), line("box-net-server", 4)];
    expect(outageWhy(outage, dropped, NOW).text).toBe("הרשת האלחוטית התנתקה");
    const noInternet = [onWifi, line("box-net-internet", 3, {}, { link: "W", underlying: "E" }), line("box-net-server", 4)];
    expect(outageWhy(outage, noInternet, NOW).text).toBe("אין אינטרנט ברשת האלחוטית");
  });

  it("does not blame the spare Wi-Fi of a cable box whose 'which network' line is older than the period", () => {
    // The app stamps a line with the way it last wrote down: "E" with no "which network" line loaded is the
    // cable, and the Wi-Fi beside it is the spare - a healthy cable writes no line of its own to say so.
    const spare = [line("box-net-link", 3, {}, { link: "W", linkUp: false, underlying: "E" }), line("box-net-server", 4)];
    expect(outageWhy(outage, spare, NOW).text).toBe("יש אינטרנט אבל השרת לא ענה");
    const spareInternet = [line("box-net-internet", 3, {}, { link: "W", underlying: "E" }), line("box-net-server", 4)];
    expect(outageWhy(outage, spareInternet, NOW).text).toBe("יש אינטרנט אבל השרת לא ענה");
    // A line with no stamp (an older app) still counts as the Wi-Fi when no cable was written of.
    const unstamped = [line("box-net-link", 3, {}, { link: "W", linkUp: false }), line("box-net-server", 4)];
    expect(outageWhy(outage, unstamped, NOW).text).toBe("הרשת האלחוטית התנתקה");
    // And one stamped "W" counts on its own.
    const stamped = [line("box-net-link", 3, {}, { link: "W", linkUp: false, underlying: "W" }), line("box-net-server", 4)];
    expect(outageWhy(outage, stamped, NOW).text).toBe("הרשת האלחוטית התנתקה");
  });

  it("does not read the 'no network at all' line as the network the board was on", () => {
    const lines = [
      line("box-net-way", -600, { level: "warn" }, { underlying: "W" }),
      line("box-net-way", 2, { level: "warn" }, {}),
      line("box-net-link", 2, {}, { link: "W" }),
    ];
    expect(outageWhy(outage, lines, NOW).text).toBe("הרשת האלחוטית התנתקה");
    // And says it when nothing more precise was written.
    expect(outageWhy(outage, [line("box-net-way", 2, { level: "warn" }, {})], NOW).text).toBe("לקופסה לא היה שום חיבור לרשת");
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
    expect(outageWhy(outage, lines, NOW).text).toBe("לא ידוע: לא הגיעו שורות מיומן הקופסה לזמן הזה");
  });

  it("blames the page itself when the box went on writing ordinary lines", () => {
    const lines = [line("box-start", 100, { level: "info" })];
    const why = outageWhy(outage, lines, NOW);
    expect(why.text).toBe("כנראה הלוח עצמו נתקע או הוסתר (הקופסה פעלה)");
    expect(why.guessed).toBe(true);
  });

  it("never says all was well when the box wrote nothing", () => {
    const why = outageWhy(outage, [line("outage", 10, { details: {} })], NOW);
    expect(why.text).toBe("לא ידוע: לא הגיעו שורות מיומן הקופסה לזמן הזה");
    expect(why.evidence).toBeNull();
  });

  it("does not say the box wrote nothing while the outage goes on, nor that it has no internet", () => {
    // The box may keep its journal for the internet, or be online with a frozen page: not known yet.
    const ongoing = { deviceId: "d1", from: new Date(T0), to: null };
    const why = outageWhy(ongoing, [], NOW);
    expect(why.text).toBe("עוד לא ידוע: שורות מיומן הקופסה עוד לא הגיעו");
    expect(why.text).not.toContain("אינטרנט");
    expect(why.guessed).toBe(true);
  });

  it("reads an outage still going on up to now", () => {
    const ongoing = { deviceId: "d1", from: new Date(T0), to: null };
    expect(outageWhy(ongoing, [line("box-sleep", 895)], NOW).text).toBe("הקופסה נרדמה");
  });
});
