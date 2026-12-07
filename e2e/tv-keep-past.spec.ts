import { test, expect } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG } from "../src/tv/config";
/**
 * A prayer that has passed keeps the colour of the rest (TvConfig.keepPast,
 * the gabbai of אפי קפיטל, 7.12.2026): one switch in the editor's "תוכן",
 * for the whole board and every kit, saved on the board itself.
 */
test("what has passed in the colour of the rest: one switch for the whole board, saved", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  const kit = applyDesign(structuredClone(DEFAULT_TV_CONFIG), BUILTIN_DESIGNS.find((d) => d.id === "d_room_woodarches")!);
  const server = await serveEditor(page, JSON.parse(JSON.stringify(kit)));
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("tab", { name: "תוכן" }).click();
  await expect(page.locator(".tv-root.keeps-past")).toHaveCount(0);
  const toggle = page.getByRole("switch", { name: "תפילה שעברה נשארת באותו צבע" });
  await toggle.click();
  await expect(page.locator(".tv-root.keeps-past").first()).toBeVisible();
  if (process.env.KEEP_PAST_SHOT) await page.locator("#content-keep-past").screenshot({ path: process.env.KEEP_PAST_SHOT });
  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  expect((server.saved() as { keepPast: boolean }).keepPast).toBe(true);
});
