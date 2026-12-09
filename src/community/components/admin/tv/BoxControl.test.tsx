import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const state = vi.hoisted(() => ({ admin: true, sent: [] as { device_id: string; command: string }[], answer: null as null | { status: string; output: string | null; exit_code: number | null }, times: {} as { expires_at?: string; started_at?: string | null } }));

vi.mock("@community/lib/useMyCommunities", () => ({ useIsPlatformAdmin: () => state.admin }));
vi.mock("./tvAdminData", () => {
  const row = () => ({ id: 7, command: state.sent.at(-1)?.command ?? "", status: state.answer?.status ?? "pending", exit_code: state.answer?.exit_code ?? null, output: state.answer?.output ?? null, created_at: "2026-12-09T14:00:00Z", expires_at: "2999-01-01T00:00:00Z", started_at: null, ...state.times });
  const table = () => ({
    insert: (v: { device_id: string; command: string }) => {
      state.sent.push(v);
      return { select: () => ({ single: async () => ({ data: { ...row(), status: "pending" }, error: null }) }) };
    },
    select: () => ({
      eq: (col: string) =>
        col === "id"
          ? { maybeSingle: async () => ({ data: row(), error: null }) }
          : { order: () => ({ limit: async () => ({ data: state.sent.length ? [row()] : [], error: null }) }) },
    }),
  });
  return { tvDb: { from: () => table() } };
});

import { BOX_ACTIONS, BoxControl, commandName, describeStatus, shownStatus } from "./BoxControl";

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  vi.useFakeTimers();
  state.admin = true;
  state.sent = [];
  state.answer = null;
  state.times = {};
});
afterEach(() => vi.useRealTimers());

describe("the box itself, from the screens' page", () => {
  it("what the box says is on its screen, in the gabbai's words", () => {
    expect(describeStatus("  topResumedActivity=ActivityRecord{1 u0 com.ticnutai.bsr3synagogue.tv/.MainActivity t5}\n  mWakefulness=Awake")).toBe("על המסך: הלוח");
    expect(describeStatus("topResumedActivity=ActivityRecord{2 u0 com.google.android.youtube.tv/com.google.Main t9}\nmWakefulness=Awake")).toBe("על המסך: אפליקציית הסרטונים");
    expect(describeStatus("ResumedActivity: ActivityRecord{3 u0 com.ticnutai.bsr3synagogue.tv/.MainActivity t5}\nmWakefulness=Asleep")).toBe("הקופסה ישנה (המסך שלה כבוי). מאחור: הלוח");
    // Any other app: in words, as the box's own journal says it - never its code name.
    expect(describeStatus("topResumedActivity=ActivityRecord{4 u0 com.netflix.ninja/.MainActivity t3}\nmWakefulness=Awake")).toBe("על המסך: אפליקציית סרטים");
    expect(describeStatus("topResumedActivity=ActivityRecord{5 u0 com.google.android.apps.tv.dreamx/.DreamActivity t2}\nmWakefulness=Awake")).toBe("על המסך: שומר המסך");
    expect(describeStatus("topResumedActivity=ActivityRecord{6 u0 com.example.game/.Play t8}\nmWakefulness=Awake")).toBe("על המסך: אפליקציה אחרת");
    expect(commandName(BOX_ACTIONS.board.command)).toBe("החזרת הלוח למסך");
    expect(commandName("pm list packages")).toBe("pm list packages");
  });

  it("shows a command the server has not ended yet as it would end it: no box asked since", () => {
    const now = Date.parse("2026-12-09T15:00:00Z");
    const row = { expires_at: "2026-12-09T14:10:00Z", started_at: null };
    // Left waiting past its time: expired.
    expect(shownStatus({ ...row, status: "pending" }, now)).toEqual({ status: "expired", note: "" });
    expect(shownStatus({ ...row, status: "pending", expires_at: "2026-12-09T15:05:00Z" }, now)).toEqual({ status: "pending", note: "" });
    // Taken more than a quarter of an hour ago and never answered: failed.
    expect(shownStatus({ ...row, status: "running", started_at: "2026-12-09T14:40:00Z" }, now)).toEqual({ status: "failed", note: "לא חזרה תשובה מהקופסה" });
    expect(shownStatus({ ...row, status: "running", started_at: "2026-12-09T14:50:00Z" }, now)).toEqual({ status: "running", note: "" });
    // An ended command stays as the server wrote it.
    expect(shownStatus({ ...row, status: "done" }, now)).toEqual({ status: "done", note: "" });
  });

  it("the list of last commands: a command no box took in time reads as expired", async () => {
    wrap(<BoxControl deviceId="d1" deviceName="מסך בית הכנסת" />);
    fireEvent.click(screen.getByRole("button", { name: /שליטה בקופסה עצמה/ }));
    state.times = { expires_at: "2026-01-01T00:00:00Z" };
    fireEvent.click(screen.getByRole("button", { name: "החזרת הלוח למסך" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(80_000); });
    expect(screen.getByTestId("box-history").textContent).toContain("הקופסה לא לקחה את הפקודה בזמן");
    expect(screen.getByTestId("box-history").textContent).not.toContain("ממתין לקופסה");
  });

  it("is not there at all for a gabbai who is not the platform's administrator", () => {
    state.admin = false;
    const { container } = wrap(<BoxControl deviceId="d1" deviceName="מסך בית הכנסת" />);
    expect(container.innerHTML).toBe("");
  });

  it("asks the box what is on its screen, and says the answer", async () => {
    wrap(<BoxControl deviceId="d1" deviceName="מסך בית הכנסת" />);
    fireEvent.click(screen.getByRole("button", { name: /שליטה בקופסה עצמה/ }));
    fireEvent.click(screen.getByRole("button", { name: "מה מוצג עכשיו" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    expect(state.sent).toEqual([{ device_id: "d1", command: BOX_ACTIONS.status.command }]);
    state.answer = { status: "done", exit_code: 0, output: "topResumedActivity=ActivityRecord{2 u0 com.google.android.youtube.tv/x.Main t9}\nmWakefulness=Awake" };
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(screen.getByTestId("box-answer").textContent).toContain("על המסך: אפליקציית הסרטונים");
  });

  it("a box that does not answer: said plainly, with what it may be", async () => {
    wrap(<BoxControl deviceId="d1" deviceName="מסך בית הכנסת" />);
    fireEvent.click(screen.getByRole("button", { name: /שליטה בקופסה עצמה/ }));
    fireEvent.click(screen.getByRole("button", { name: "החזרת הלוח למסך" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(80_000); });
    expect(screen.getByTestId("box-answer").textContent).toContain("הקופסה לא ענתה");
  });

  it("a command the box took and has not finished: not said as a box that did not answer", async () => {
    wrap(<BoxControl deviceId="d1" deviceName="מסך בית הכנסת" />);
    fireEvent.click(screen.getByRole("button", { name: /שליטה בקופסה עצמה/ }));
    fireEvent.click(screen.getByRole("button", { name: "החזרת הלוח למסך" }));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    state.answer = { status: "running", exit_code: null, output: null };
    await act(async () => { await vi.advanceTimersByTimeAsync(80_000); });
    const text = screen.getByTestId("box-answer").textContent ?? "";
    expect(text).toContain("הקופסה קיבלה את הפקודה ועוד לא סיימה");
    expect(text).not.toContain("לא ענתה");
  });
});
