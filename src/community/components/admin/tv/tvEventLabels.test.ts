/**
 * The screens' log in words: every kind the box writes has a Hebrew name, lines are told apart by who
 * wrote them, and a box's backlog does not spray the admin with alerts.
 */
import { describe, expect, it } from "vitest";

import { boxStatus, type TvDevice } from "./tvAdminData";
import { OUTAGE_EVIDENCE_KINDS } from "./outageWhy";
import { BOX_LOG_FILTER, BOX_VERDICT_KINDS, eventSource, KIND_LABELS, kindLabel, OLD_BOX_LINE_MS, shouldToastTvError } from "./tvEventLabels";

const NOW = Date.UTC(2026, 11, 9, 3, 46, 0);
const ago = (ms: number) => new Date(NOW - ms).toISOString();

// Every kind the app on the box writes (android-tv/.../tv/*.java), and the server's own.
const BOX_KINDS = [
  "box-start", "box-gap", "box-exit", "box-renderer", "box-page", "box-cpu-sleep", "box-freeze", "box-alarm",
  "box-sleep", "box-sleep-reason", "box-wake", "box-wake-reason", "box-wake-try", "box-shutdown", "box-power",
  "box-heat", "box-net-link", "box-net-internet", "box-net-way", "box-net-blocked", "box-net-vpn", "box-net-server",
  "box-net-snapshot", "box-network", "box-screen-cable", "box-dream", "box-covered", "box-guard", "box-awake",
  "box-settings", "box-clock", "box-update", "box-history", "box-before-silence", "box-day", "box-trimmed", "box-journal", "box-id", "server-gap",
];

// Every kind the board's page writes (src/tv), and the server's "paired".
const BOARD_KINDS = ["boot", "outage", "js-error", "command", "snapshot", "background", "update", "watchdog", "clipped", "paired"];

describe("the names of the log's lines", () => {
  it("has a Hebrew name for every kind the box and the server write", () => {
    for (const kind of BOX_KINDS) {
      expect(KIND_LABELS[kind], kind).toBeTruthy();
      expect(kindLabel(kind)).not.toBe("אירוע אחר");
    }
  });

  it("has a Hebrew name for every kind the board's page writes", () => {
    for (const kind of BOARD_KINDS) {
      expect(KIND_LABELS[kind], kind).toBeTruthy();
      expect(kindLabel(kind)).not.toBe("אירוע אחר");
    }
    // The page's update and the box's are told apart.
    expect(kindLabel("update")).not.toBe(kindLabel("box-update"));
  });

  it("names no kind in English", () => {
    for (const label of Object.values(KIND_LABELS)) expect(label).not.toMatch(/[A-Za-z]/);
  });

  it("says an unknown kind in words, not by its code", () => {
    expect(kindLabel("box-something-new")).toBe("אירוע אחר");
  });

  it("loads only kinds it can name for every screen", () => {
    for (const kind of BOX_VERDICT_KINDS) expect(KIND_LABELS[kind]).toBeTruthy();
  });

  it("loads for every screen every kind the outage column reads", () => {
    // Otherwise a verdict ("the server did not answer") is found only in the one-screen view.
    for (const kind of OUTAGE_EVIDENCE_KINDS) expect(BOX_VERDICT_KINDS as readonly string[], kind).toContain(kind);
    // And the box's signs of life in a quiet night: else "the page itself stopped" reads as "nothing arrived".
    for (const kind of ["box-day", "box-guard", "box-alarm"]) expect(BOX_VERDICT_KINDS as readonly string[], kind).toContain(kind);
  });

  it("loads every box problem for every screen, not only the verdict kinds", () => {
    expect(BOX_LOG_FILTER.startsWith("level.neq.info,kind.in.(")).toBe(true);
    for (const kind of BOX_VERDICT_KINDS) expect(BOX_LOG_FILTER).toContain(kind);
  });
});

describe("who wrote a line", () => {
  it("tells the box, the server and the board apart", () => {
    expect(eventSource({ kind: "box-sleep", details: { source: "box" } })).toBe("box");
    // The app's journal of 1.49-1.52 had the source too; a box kind alone is enough.
    expect(eventSource({ kind: "box-network", details: {} })).toBe("box");
    expect(eventSource({ kind: "server-gap", details: { source: "server" } })).toBe("server");
    expect(eventSource({ kind: "paired", details: {} })).toBe("server");
    expect(eventSource({ kind: "outage", details: { reasons: ["network"] } })).toBe("board");
  });
});

describe("alerts for errors as they arrive", () => {
  const error = (over: Record<string, unknown>) =>
    ({ level: "error", kind: "js-error", details: {}, occurred_at: ago(0), ...over }) as Parameters<typeof shouldToastTvError>[0];

  it("alerts for a fresh error of the board", () => {
    expect(shouldToastTvError(error({ occurred_at: ago(2 * 60 * 60_000) }), NOW)).toBe(true);
  });

  it("alerts for a fresh error in a box's journal", () => {
    expect(shouldToastTvError(error({ kind: "box-renderer", details: { source: "box" }, occurred_at: ago(60_000) }), NOW)).toBe(true);
  });

  it("stays quiet for the old errors of a box's backlog, sent after a night offline", () => {
    expect(shouldToastTvError(error({ kind: "box-exit", details: { source: "box" }, occurred_at: ago(OLD_BOX_LINE_MS + 1000) }), NOW)).toBe(false);
    expect(shouldToastTvError(error({ kind: "box-gap", details: { source: "box" }, occurred_at: ago(13 * 60 * 60_000) }), NOW)).toBe(false);
  });

  it("never alerts for warnings or information", () => {
    expect(shouldToastTvError(error({ level: "warn" }), NOW)).toBe(false);
    expect(shouldToastTvError(error({ level: "info", details: { source: "box" } }), NOW)).toBe(false);
  });
});

describe("the box beside the page", () => {
  const device = (lastSeenAgo: number) =>
    ({ id: "d1", name: "מסך", approved: true, last_seen_at: ago(lastSeenAgo) }) as unknown as TvDevice;

  it("says nothing while the page reports", () => {
    expect(boxStatus(device(30_000), ago(60_000), NOW)).toBeNull();
  });

  it("says nothing for a box that never beat (older app)", () => {
    expect(boxStatus(device(40 * 60_000), null, NOW)).toBeNull();
  });

  it("says the box is up when only the page is silent", () => {
    expect(boxStatus(device(40 * 60_000), ago(2 * 60_000), NOW)).toBe("הקופסה ערה ומחוברת, אבל הלוח עצמו לא מדווח כבר 40 דק׳");
  });

  it("does not call a box awake when its screen was off, or the board not on it, at its last beat", () => {
    expect(boxStatus(device(40 * 60_000), ago(2 * 60_000), NOW, { inter: false, front: false })).toBe(
      "הקופסה מחוברת, אבל המסך שלה כבוי והלוח לא מדווח כבר 40 דק׳",
    );
    expect(boxStatus(device(40 * 60_000), ago(2 * 60_000), NOW, { inter: true, front: false })).toBe(
      "הקופסה ערה ומחוברת, אבל הלוח לא על המסך ולא מדווח כבר 40 דק׳",
    );
  });

  it("says when the box is silent too", () => {
    expect(boxStatus(device(40 * 60_000), ago(30 * 60_000), NOW)).toBe("גם הקופסה עצמה לא מדווחת כבר 30 דק׳");
  });
});
