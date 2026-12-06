/**
 * Coming up, the screen stays dark until it has its synagogue's settings
 * (TvApp's boot): not the default board first, then the general card of the
 * day, then the board's own - three screens in fifteen seconds at אפי קפיטל
 * (6.12.2026). Without settings for ten seconds, it shows what it has.
 */
import { act, cleanup, render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_TV_CONFIG } from "./config";
import type { BoardData } from "./useBoardData";

const data: BoardData = {
  settings: null, minyanim: [], categories: [], announcements: [], shiurim: [], overrides: [],
  stale: false, anyLoaded: true, sync: { status: "live", lastSyncedAt: null },
};
let configUpdatedAt: string | null = null;
vi.mock("./useDeviceLink", () => ({
  useDeviceLink: () => ({ status: { approved: true, online: true, name: "מסך" }, link: { current: { log: vi.fn(), reportNow: vi.fn() } }, config: structuredClone(DEFAULT_TV_CONFIG), configUpdatedAt }),
}));
vi.mock("./useBoardData", async (orig) => ({ ...(await orig<typeof import("./useBoardData")>()), useBoardData: () => data }));
vi.mock("./watchdog", async (orig) => ({ ...(await orig<typeof import("./watchdog")>()), setWatchdogReport: () => {}, watchMainThread: () => () => {}, scheduleNightlyRefresh: () => () => {} }));
vi.stubGlobal("__APP_VERSION__", "בדיקה");
const { TvApp } = await import("./TvApp");

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.setSystemTime(new Date("2026-10-14T08:00:00Z"));
  // A screen of a synagogue, whose settings have not come yet.
  localStorage.setItem("shul-tv-community", JSON.stringify({ id: "c1", slug: "main", name: "בית הכנסת" }));
  configUpdatedAt = null;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  localStorage.clear();
});

describe("a screen coming up", () => {
  it("stays dark until its synagogue's settings are there - no default board in between", () => {
    const { container } = render(<QueryClientProvider client={new QueryClient()}><TvApp /></QueryClientProvider>);
    expect(container.querySelector('[data-testid="tv-boot"]')).not.toBeNull();
    expect(container.querySelector(".tv-root")).toBeNull();
  });

  it("with its settings already in hand, shows the board at once", () => {
    configUpdatedAt = "2026-10-01T10:00:00Z";
    const { container } = render(<QueryClientProvider client={new QueryClient()}><TvApp /></QueryClientProvider>);
    expect(container.querySelector('[data-testid="tv-boot"]')).toBeNull();
    expect(container.querySelector(".tv-root")).not.toBeNull();
  });

  it("with no settings for ten seconds, shows what it has", async () => {
    const { container } = render(<QueryClientProvider client={new QueryClient()}><TvApp /></QueryClientProvider>);
    await act(async () => {
      vi.advanceTimersByTime(10_500);
    });
    // The board is drawn behind the dark screen, and comes up when it is painted (a frame later).
    expect(container.querySelector(".tv-root")).not.toBeNull();
  });
});
