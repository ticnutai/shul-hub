import type { TvEvent } from "./tvAdminData";

/**
 * The screens' log in the gabbai's words: what each kind of line is, and where it came from.
 *
 * Three writers share one log (tv_events): the board's page (outages it measured, errors, commands),
 * the app on the box itself - its black box (app 1.49+, `details.source === "box"`: sleep and wake,
 * power, network, crashes, the gaps it found on starting) - and the server, which writes what only it
 * can see (a silence it measured with its own clock).
 */
export const KIND_LABELS: Record<string, string> = {
  boot: "הפעלה",
  outage: "ניתוק",
  "js-error": "שגיאת תוכנה",
  command: "פקודה",
  snapshot: "צילום מסך",
  paired: "צימוד",
  background: "אפליקציה אחרת",
  // The screen protected itself: something ran away and was switched off.
  watchdog: "הגנה עצמית",
  // Something on the wall did not fit its frame (screenHealth.ts).
  clipped: "לא נכנס במסך",
  // The board's page updating the app (TvApp, useApkUpdate) - told apart from the box's own "box-update".
  update: "עדכון אפליקציה",
  // The box's own journal (the app on the box, BoxJournal and friends).
  "box-start": "הפעלת האפליקציה",
  "box-gap": "הפסקה בפעולה",
  "box-exit": "למה האפליקציה נסגרה",
  "box-renderer": "הדף קרס",
  "box-page": "דף הלוח",
  "box-cpu-sleep": "המעבד ישן",
  "box-freeze": "האפליקציה נתקעה",
  "box-alarm": "בדיקה אוטומטית",
  "box-sleep": "שינה",
  "box-sleep-reason": "סיבת השינה",
  "box-wake": "התעוררות",
  "box-wake-reason": "סיבת ההתעוררות",
  "box-wake-try": "ניסיון להעיר",
  "box-shutdown": "כיבוי",
  "box-power": "חיסכון בחשמל",
  "box-heat": "חום",
  "box-net-link": "חיבור לנתב",
  "box-net-internet": "אינטרנט",
  "box-net-way": "דרך החיבור",
  "box-net-blocked": "אינטרנט חסום",
  "box-net-vpn": "רשת ניהול מרחוק",
  "box-net-server": "השרת",
  "box-net-snapshot": "מצב הרשת",
  "box-network": "רשת",
  "box-screen-cable": "כבל המסך",
  "box-dream": "שומר מסך",
  "box-covered": "הלוח מכוסה",
  "box-guard": "השומר",
  "box-awake": "הגדרות שינה",
  "box-settings": "הגדרות הקופסה",
  "box-clock": "שעון",
  "box-memory": "זיכרון",
  "box-update": "עדכון",
  "box-history": "רישומי הקופסה",
  "box-before-silence": "לפני השקט",
  "box-day": "סיכום יממה",
  "box-trimmed": "שורות שנמחקו",
  "box-journal": "שורות שהשרת דחה",
  "box-id": "זיהוי הקופסה",
  "server-gap": "השרת לא שמע",
};

/** A kind of event this version does not know yet (a newer box): said in words, not by its code name. */
export const kindLabel = (kind: string) => KIND_LABELS[kind] ?? "אירוע אחר";

export type EventSource = "box" | "board" | "server";

export const SOURCE_LABELS: Record<EventSource, string> = {
  box: "יומן הקופסה",
  board: "הלוח",
  server: "השרת",
};

/** Who wrote the line: the app on the box, the server, or the board's page. */
export function eventSource(e: Pick<TvEvent, "kind" | "details">): EventSource {
  const source = (e.details as { source?: unknown } | null | undefined)?.source;
  if (source === "box" || e.kind.startsWith("box-")) return "box";
  if (source === "server" || e.kind === "server-gap" || e.kind === "paired") return "server";
  return "board";
}

/**
 * The box's lines that say why a board went dark, whatever their level: loaded for every screen with the
 * page's own log, together with every box line that is a problem (BOX_LOG_FILTER). Every kind outageWhy
 * reads must be here (tested), or its verdict can never be found in the ordinary view - and so must the
 * box's few ordinary signs of life in a quiet time (the day's summary, the guard, the quarter-hour check),
 * since any box line inside an outage says the box was up and the page itself stopped. The rest of a box's
 * journal (its ordinary information) is loaded for one screen when asked for.
 */
export const BOX_VERDICT_KINDS = [
  "box-gap",
  "box-cpu-sleep",
  "box-exit",
  "box-renderer",
  "box-sleep",
  "box-sleep-reason",
  "box-net-blocked",
  "box-net-internet",
  "box-net-link",
  "box-net-server",
  // Which network the board was on: a Wi-Fi line is a cause only when the board was on the Wi-Fi.
  "box-net-way",
  "box-power",
  "box-start",
  // Signs of life in a quiet time: rare, and enough to tell "the page stopped" from "nothing arrived".
  "box-day",
  "box-guard",
  "box-alarm",
  "box-wake-try",
  "box-heat",
  "box-update",
] as const;

/**
 * The box's lines loaded for every screen (a PostgREST `or`, with `kind like 'box-%'`): every warning and
 * error - another app over the board, the TV's cable, the app of 1.52 and its network lines - and the
 * information lines of the verdict kinds.
 */
export const BOX_LOG_FILTER = `level.neq.info,kind.in.(${BOX_VERDICT_KINDS.join(",")})`;

/** A box line older than this when it arrives is history (a backlog sent after an outage), not news. */
export const OLD_BOX_LINE_MS = 10 * 60_000;

/**
 * Should an inserted line pop up for the admin? Only errors, and not a box's backlog: a box that was
 * offline all night sends its journal at once when it is back, and every old error in it would have
 * sprayed the screen with alerts at 03:46.
 */
export function shouldToastTvError(e: Pick<TvEvent, "level" | "kind" | "details" | "occurred_at">, now: number) {
  if (e.level !== "error") return false;
  if (eventSource(e) === "box") {
    const at = new Date(e.occurred_at).getTime();
    if (!Number.isFinite(at) || now - at > OLD_BOX_LINE_MS) return false;
  }
  return true;
}
