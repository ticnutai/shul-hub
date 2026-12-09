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
 * "כנראה", since only the timing links it. A box whose lines did not arrive is said as not known - never
 * as "all was well" (and, while the outage goes on, as not known yet: a box with no internet keeps its
 * journal until it is back).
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
/** A gap's span and the page's outage are each measured to about a minute (stamps, heartbeats). */
const SPAN_SLACK_MS = 2 * 60_000;
/** BoxEvidence.bootReasonHe for a boot after the power came back. */
const COLD_BOOT_HE = "הדלקה אחרי שהחשמל חזר";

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
    // A line the box held back (its limit) and wrote later carries the moment the change really happened.
    .map((e) => {
      const seen = det(e).seenAt;
      return { e, at: typeof seen === "number" && Number.isFinite(seen) ? seen : new Date(e.occurred_at).getTime() };
    })
    .filter(({ at }) => Number.isFinite(at))
    .sort((a, b) => a.at - b.at);
  const inWindow = ofBox.filter(({ at }) => at >= from - MARGIN_MS && at <= to + MARGIN_MS);

  const inside = (at: number) => at >= from && at <= to;
  const say = (text: string, e: TvEvent, at: number): OutageCause => {
    const guessed = !inside(at);
    return { text: guessed ? `כנראה ${text}` : text, evidence: e.kind, guessed };
  };
  const find = (test: (e: TvEvent) => boolean) => inWindow.find(({ e }) => test(e));
  // A gap line is dated at the gap's start: it may well open before the page noticed. It measures the
  // darkness itself, from the box's own stamps (not timing alone) - but only when its own span meets the
  // outage. One whose span lies wholly in the margins (a restart 3 minutes after an internet outage ended)
  // is another event: it is not said with certainty, and the causes found inside the outage come first.
  // Its end is this boot's clock: not used while that clock was not set yet.
  const spanMeets = ({ e, at }: { e: TvEvent; at: number }) => {
    const d = det(e);
    const end = d.clockKnown !== false ? Date.parse(str(d.to)) : NaN;
    const until = Number.isFinite(end) && end >= at ? end : at;
    return at <= to + SPAN_SLACK_MS && until >= from - SPAN_SLACK_MS;
  };
  const gaps = inWindow.filter(({ e }) => e.kind === "box-gap");
  const gap = (verdict: string) => gaps.find((x) => det(x.e).verdict === verdict && spanMeets(x));
  // The reason the box's system gave for its boot, from the boot after the gap.
  const bootWhy = (since: number) =>
    inWindow
      .filter((x) => x.e.kind === "box-start" && x.at >= since)
      .map(({ e }) => reasonOf(det(e).bootReasonHe))
      .find((s) => s) ?? "";
  const gapText = (g: { e: TvEvent; at: number }) => {
    const d = det(g.e);
    if (d.verdict === "power") {
      // A boot with no orderly shutdown before it: a power cut, a pulled plug - or a crash of the box's
      // system, or its watchdog, which the boot reason tells apart where the box's system gave one.
      const why = bootWhy(g.at);
      // The app had stopped before the box went down: the shutdown's word reaches only a running app, so
      // its absence says nothing of how the box went off (BoxStamp.sayGap: orderUnknown).
      if (d.orderUnknown === true || d.lastAlive === "appStopped")
        return `האפליקציה הפסיקה לפעול, ואחר כך הקופסה כבתה או הופעלה מחדש (לא ידוע אם בצורה מסודרת)${why ? ` (סיבת ההדלקה: ${why})` : ""}`;
      const tail = why && why !== COLD_BOOT_HE ? `(סיבת ההדלקה: ${why})` : "(כנראה הפסקת חשמל)";
      // A box that was asleep at its last sign of life went off some time after it.
      if (d.offKnown !== false)
        return why === COLD_BOOT_HE
          ? "הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)"
          : why
            ? `הקופסה כבתה בלי כיבוי מסודר ${tail}`
            : "כנראה הפסקת חשמל (הקופסה כבתה בלי כיבוי מסודר)";
      return `הקופסה ישנה, ובמהלך השינה כבתה בלי כיבוי מסודר ${tail}`;
    }
    if (d.verdict === "reboot") {
      // A restart or a shutdown the admin sent from the server (BoxStamp.sayGap: asked).
      const asked = str(d.asked);
      if (asked) return asked === "shutdown" ? "הקופסה כובתה בפקודה מרחוק" : "הקופסה הופעלה מחדש בפקודה מרחוק";
      // An orderly shutdown: a restart, or the box switched off and on again later (the box cannot tell).
      const why = bootWhy(g.at);
      return `הקופסה כובתה או הופעלה מחדש בצורה מסודרת${why ? ` (סיבת ההדלקה: ${why})` : ""}`;
    }
    return "האפליקציה נסגרה והקופסה נשארה דלוקה";
  };

  // 1. The power.
  const power = gap("power");
  if (power) return { text: gapText(power), evidence: "box-gap", guessed: false };

  // 2. A shutdown or a restart, with the reason the box's system gave where it gave one.
  const reboot = gap("reboot");
  if (reboot) return { text: gapText(reboot), evidence: "box-gap", guessed: false };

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
  if (appDied) return { text: gapText(appDied), evidence: "box-gap", guessed: false };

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
  // the cable as a spare, so a Wi-Fi line is a cause only when the board was on the Wi-Fi then; a Wi-Fi
  // hiccup beside a working cable is not. Which one it was on: the line's own `underlying` when it says the
  // Wi-Fi, else the box's last "which network" line before it that names one (the lines "no network at all"
  // and "the network is back" name none), else the line's own `underlying`. The app now writes there the
  // way it last wrote down before the change (NetWatch.underlying), so a Wi-Fi line stamped "E" is the spare
  // beside the cable - the usual box, whose "which network" line is written only when its app starts or the
  // way changes, and so is often older than the period loaded. Older app versions wrote it from the network
  // after the change (a dead cable under a board on the Wi-Fi read "E"), so a "which network" line before
  // the line still decides over its "E". A line with no stamp at all (an older app) counts as the Wi-Fi
  // unless the box wrote of its cable in what was loaded.
  const physicalOf = (e: TvEvent) => {
    const u = str(det(e).underlying);
    return u === "E" || u === "W" ? u : "";
  };
  const cableSeen = ofBox.some(
    ({ e }) =>
      // Only a line about the cable itself: the address-change and app/system-disagreement lines name no link,
      // and a Wi-Fi line's "E" from an older app may be a cable with no internet under a board on the Wi-Fi.
      ((e.kind === "box-net-link" || e.kind === "box-net-internet") && str(det(e).link) === "E") ||
      (e.kind === "box-net-way" && physicalOf(e) === "E"),
  );
  const onWifi = ({ e, at }: { e: TvEvent; at: number }) => {
    if (e.kind !== "box-net-way" && physicalOf(e) === "W") return true;
    const way = [...ofBox].reverse().find((x) => x.e.kind === "box-net-way" && x.at <= at && !!physicalOf(x.e));
    return way ? physicalOf(way.e) === "W" : physicalOf(e) === "" && !cableSeen;
  };
  const counts = (x: { e: TvEvent; at: number }) => linkOf(x.e) === "E" || onWifi(x);
  const link = inWindow.find((x) => x.e.kind === "box-net-link" && isProblem(x.e) && counts(x));
  if (link) return say(linkOf(link.e) === "W" ? "הרשת האלחוטית התנתקה" : "כבל הרשת התנתק או שהנתב כבה", link.e, link.at);
  const internet = inWindow.find((x) => x.e.kind === "box-net-internet" && isProblem(x.e) && counts(x));
  if (internet) return say(linkOf(internet.e) === "W" ? "אין אינטרנט ברשת האלחוטית" : "אין אינטרנט בכבל", internet.e, internet.at);
  // The box had no network at all (NetWatch.checkNone: a "which network" problem line that names none).
  const none = find((e) => e.kind === "box-net-way" && isProblem(e) && typeof det(e).underlying !== "string");
  if (none) return say("לקופסה לא היה שום חיבור לרשת", none.e, none.at);

  // 7. There was internet; the server did not answer.
  const server = find((e) => e.kind === "box-net-server" && isProblem(e));
  if (server) return say("יש אינטרנט אבל השרת לא ענה", server.e, server.at);

  // 8. The box was writing all along: it was up - the page itself stopped or was hidden.
  const any = inWindow.find(({ at }) => inside(at));
  if (any) return { text: "כנראה הלוח עצמו נתקע או הוסתר (הקופסה פעלה)", evidence: any.e.kind, guessed: true };

  // 9. A gap of the box's found only in the margins: timing alone links it.
  const near = gaps.find(({ e }) => ["power", "reboot", "appdied"].includes(str(det(e).verdict)));
  if (near) {
    const text = gapText(near);
    // The whole sentence is hedged once: drop the inner "probably" of the power tail.
    const hedged = text.startsWith("כנראה ") ? text : `כנראה ${text.replace("(כנראה הפסקת חשמל)", "(הפסקת חשמל)")}`;
    return { text: hedged, evidence: "box-gap", guessed: true };
  }

  // 10. Nothing arrived. While the outage goes on it is not known yet: a box with no internet keeps its
  // journal on it, but a box that is online and writes nothing loaded (its page froze) looks the same here -
  // so say nothing of its internet. After it, say only what arrived - not that the box wrote nothing.
  if (!outage.to) return { text: "עוד לא ידוע: שורות מיומן הקופסה עוד לא הגיעו", evidence: null, guessed: true };
  return { text: "לא ידוע: לא הגיעו שורות מיומן הקופסה לזמן הזה", evidence: null, guessed: true };
}
