import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";

const state = vi.hoisted(() => ({ admin: true, sent: [] as { device_id: string; command: string }[], answer: null as null | { status: string; output: string | null; exit_code: number | null } }));

vi.mock("@community/lib/useMyCommunities", () => ({ useIsPlatformAdmin: () => state.admin }));
vi.mock("./tvAdminData", () => {
  const row = () => ({ id: 7, command: state.sent.at(-1)?.command ?? "", status: state.answer?.status ?? "pending", exit_code: state.answer?.exit_code ?? null, output: state.answer?.output ?? null, created_at: "2026-12-09T14:00:00Z" });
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

import { BOX_ACTIONS, BoxControl, commandName, describeStatus } from "./BoxControl";

const wrap = (ui: ReactNode) => render(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

beforeEach(() => {
  vi.useFakeTimers();
  state.admin = true;
  state.sent = [];
  state.answer = null;
});
afterEach(() => vi.useRealTimers());

describe("the box itself, from the screens' page", () => {
  it("what the box says is on its screen, in the gabbai's words", () => {
    expect(describeStatus("  topResumedActivity=ActivityRecord{1 u0 com.ticnutai.bsr3synagogue.tv/.MainActivity t5}\n  mWakefulness=Awake")).toBe("על המסך: הלוח");
    expect(describeStatus("topResumedActivity=ActivityRecord{2 u0 com.google.android.youtube.tv/com.google.Main t9}\nmWakefulness=Awake")).toBe("על המסך: אפליקציית הסרטונים");
    expect(describeStatus("ResumedActivity: ActivityRecord{3 u0 com.ticnutai.bsr3synagogue.tv/.MainActivity t5}\nmWakefulness=Asleep")).toBe("הקופסה ישנה (המסך שלה כבוי). מאחור: הלוח");
    expect(commandName(BOX_ACTIONS.board.command)).toBe("החזרת הלוח למסך");
    expect(commandName("pm list packages")).toBe("pm list packages");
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
});
