import type { TvEvent } from "./tvAdminData";
import { eventSource } from "./tvEventLabels";

/**
 * Why a screen was dark, from its box's own journal.
 *
 * The page's outage line says for how long and what the page itself saw ("no network", "the server did
 * not answer") - and nothing at all when the page itself was what stopped. The app on the box (1.53+)
 * writes down what happened to the box: the power, a restart, the app closing, the box falling asleep,
 * its network blocked or gone. This picks the strongest of those found around the outage.
 *
 * Lines are looked for from 5 minutes before the outage to 5 minutes after it. The first match, in this
 * order, is the cause shown; one found only in those margins (not inside the outage itself) is said with
 * "כנראה", since only the timing links it. A box that wrote nothing at all is said as not known - never
 * as "all was well".
 */

export interface OutageSpan {
  deviceId: string;
  from: Date;
  to: Date | null;
}

export interface OutageCause {
  /** The cause in words, "כנראה" included where it rests on timing alone. */
  text: string;
  /** The kind of the line it rests on; null when nothing was found. */
  evidence: string | null;
  /** Rests on timing alone (or on no line at all). */
  guessed: boolean;
}

const MARGIN_MS = 5 * 60_000;

/**
 * Every kind this reads. The ordinary log loads a box's lines only of BOX_VERDICT_KINDS (and its problems):
 * a kind missing there would make its verdict unreachable outside the one-screen view (tested).
 */
export const OUTAGE_EVIDENCE_KINDS = [
  "box-gap",
  "box-start",
  "box-exit",
  "box-renderer",
  "box-cpu-sleep",
  "box-sleep-reason",
  "box-sleep",
  "box-net-blocked",
  "box-net-link",
  "box-net-internet",
  "box-net-way",
  "box-net-server",
] as const;

/** What the box's system says when it gives no reason (BoxEvidence.bootReasonHe / sleepReasonHe): no reason to show. */
export const NO_REASON_HE = "סיבה שהמערכת לא פירטה";

type Details = Record<string, unknown>;
const det = (e: TvEvent) => (e.details ?? {}) as Details;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const reasonOf = (v: unknown) => (str(v) && str(v) !== NO_REASON_HE ? str(v) : "");

/** A line that says something went wrong (the box writes its recoveries as plain information). */
const isProblem = (e: TvEvent) => e.level !== "info";

/**
 * The app itself, or only a part of it (the browser part that draws the board). Lines from before the box
 * said so: a part's process has a name of its own after the app's (`<app>:<part>`).
 */
const isMainExit = (e: TvEvent) => {
  const d = det(e);
  if (typeof d.main === "boolean") return d.main;
  return !str(d.processName).includes(":");
};

/** Which physical network a line is about: "E" the cable, "W" the Wi-Fi (lines without it: the cable). */
const linkOf = (e: TvEvent) => (str(det(e).link) === "W" ? "W" : "E");

export function outageWhy(outage: OutageSpan, lines: TvEvent[], now: number): OutageCause {
  const from = outage.from.getTime();
  const to = outage.to ? outage.to.getTime() : now;
  const ofBox = lines
    .filter((e) => e.device_id === outage.deviceId && eventSource(e) === "box")
    .map((e) => ({ e, at: new Date(e.occurred_at).getTime() }))
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => a.at - b.at);
  const inWindow = ofBox.filter(({ at }) => at >= from - MARGIN_MS && at <= to + MARGIN_MS);

  const inside = (at: number) => at >= from && at <= to;
  const say = (text: string, e: TvEvent, at: number): OutageCause => {
    const guessed = !inside(at);
    return { text: guessed ? `כנראה ${text}` : text, evidence: e.kind, guessed };
  };
  const find = (test: (e: TvEvent) => boolean) => inWindow.find(({ e }) => test(e));
  // A gap line is dated at the gap's start: it may well open before the page noticed.
  const gap = (verdict: string) => find((e) => e.kind === "box-gap" && det(e).verdict === verdict);

  // 1. The power. (A gap line measures the darkness itself, from the box's own stamps: not timing alone.)
  // A box that was asleep, or whose app had stopped, at its last sign of life went off some time after it.
  const power = gap("power");
  if (power) {
    const d = det(power.e);
    const text =
      d.offKnown !== false
        ? "הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)"
        : d.lastAlive === "appStopped"
          ? "האפליקציה הפסיקה לפעול, ואחר כך הקופסה כבתה בלי כיבוי מסודר (כנראה הפסקת חשמל)"
          : "הקופסה ישנה, ובמהלך השינה כבתה בלי כיבוי מסודר (כנראה הפסקת חשמל)";
    return { text, evidence: "box-gap", guessed: false };
  }

  // 2. A restart, with the reason the box's system gave where it gave one.
  const reboot = gap("reboot");
  if (reboot) {
    const why = inWindow.map(({ e }) => reasonOf(det(e).bootReasonHe)).find((s) => s);
    return { text: `הקופסה הופעלה מחדש${why ? ` (סיבת ההדלקה: ${why})` : ""}`, evidence: "box-gap", guessed: false };
  }

  // 3. The app closed, or the board's page crashed - the app itself first, then the page, then a part of it
  // that closed (the page's own crash line says more than its process's exit).
  const exit =
    find((e) => e.kind === "box-exit" && isProblem(e) && isMainExit(e)) ??
    find((e) => e.kind === "box-renderer") ??
    find((e) => e.kind === "box-exit" && isProblem(e));
  const appDied = gap("appdied");
  if (exit) {
    const reason = str(det(exit.e).reasonHe);
    // The app's own reasons name the app already ("נגמר הזיכרון בקופסה והמערכת סגרה את האפליקציה").
    const text =
      exit.e.kind === "box-renderer"
        ? "הדף של הלוח קרס"
        : isMainExit(exit.e)
          ? reason || "האפליקציה נסגרה"
          : `הדף של הלוח נסגר${reason ? `: ${reason}` : ""}`;
    return say(text, exit.e, exit.at);
  }
  if (appDied) return { text: "האפליקציה נסגרה והקופסה נשארה דלוקה", evidence: "box-gap", guessed: false };

  // 4. The box fell asleep - why, as the box's system said, and what kept it so.
  const sleep =
    find((e) => e.kind === "box-cpu-sleep" && isProblem(e)) ??
    find((e) => e.kind === "box-sleep-reason" && isProblem(e)) ??
    find((e) => e.kind === "box-sleep");
  if (sleep) {
    const reasonLine = find((e) => e.kind === "box-sleep-reason" && !!reasonOf(det(e).reasonHe));
    const reason = reasonLine ? reasonOf(det(reasonLine.e).reasonHe) : "";
    const lps = inWindow.some(({ e }) => det(e).lps === true);
    const cpu = find((e) => e.kind === "box-cpu-sleep" && det(e).held === true);
    const parts = [`הקופסה נרדמה${reason ? ` (${reason})` : ""}`];
    if (cpu) parts.push("המעבד הושבת למרות בקשת האפליקציה");
    if (lps) parts.push("המתנה חסכונית דלוקה");
    return say(parts.join("; "), sleep.e, sleep.at);
  }

  // 5. The box's system blocked the app's internet.
  const blocked = find((e) => e.kind === "box-net-blocked" && isProblem(e));
  if (blocked) return say("מערכת הקופסה חסמה את האינטרנט לאפליקציה", blocked.e, blocked.at);

  // 6. No router, or no internet through it - on the network the board was on. The Wi-Fi is kept on beside
  // the cable as a spare, so a Wi-Fi line is a cause only when the box said the board was on the Wi-Fi then
  // (its last "which network" line before it); a Wi-Fi hiccup beside a working cable is not.
  const onWifi = (at: number) => {
    const way = [...ofBox].reverse().find((x) => x.e.kind === "box-net-way" && x.at <= at);
    return !!way && str(det(way.e).underlying) === "W";
  };
  const counts = ({ e, at }: { e: TvEvent; at: number }) => linkOf(e) === "E" || onWifi(at);
  const link = inWindow.find((x) => x.e.kind === "box-net-link" && isProblem(x.e) && counts(x));
  if (link) return say(linkOf(link.e) === "W" ? "הרשת האלחוטית התנתקה" : "כבל הרשת התנתק או שהנתב כבה", link.e, link.at);
  const internet = inWindow.find((x) => x.e.kind === "box-net-internet" && isProblem(x.e) && counts(x));
  if (internet) return say(linkOf(internet.e) === "W" ? "אין אינטרנט ברשת האלחוטית" : "אין אינטרנט בכבל", internet.e, internet.at);

  // 7. There was internet; the server did not answer.
  const server = find((e) => e.kind === "box-net-server" && isProblem(e));
  if (server) return say("יש אינטרנט אבל השרת לא ענה", server.e, server.at);

  // 8. The box was writing all along: it was up - the page itself stopped or was hidden.
  const any = inWindow.find(({ at }) => inside(at));
  if (any) return { text: "כנראה הלוח עצמו נתקע או הוסתר (הקופסה פעלה)", evidence: any.e.kind, guessed: true };

  // 9. Nothing.
  return { text: "לא ידוע: הקופסה לא רשמה דבר בזמן הזה", evidence: null, guessed: true };
}
