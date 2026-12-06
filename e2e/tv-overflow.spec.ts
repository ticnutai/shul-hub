import { expect, test } from "@playwright/test";
import { expectNotFrozen, serveEditor } from "./support/tvEditor";

/**
 * Content that does not fit its frame: scrolled - with a stop at each end (by
 * default), or as an endless curtain - or cut. Chosen in the layout tab.
 */
const HARNESS = "/e2e/harness/editor.html";

test("the layout tab chooses what a frame does with content that does not fit", async ({ page }) => {
  await serveEditor(page, {
    screenLayout: "medallion",
    screens: [
      {
        id: "a",
        name: "הלוח",
        seconds: 20,
        blocks: [{ block: "header" }, { block: "clock" }, { block: "footer" }, { block: "prayers" }, { block: "zmanim" }, { block: "learning" }, { block: "shiurim" }, { block: "announcements" }],
      },
    ],
  });
  const res = await page.goto(HARNESS).catch(() => null);
  test.skip(!res || res.status() >= 400, "the editor harness is served by the dev server");
  const frame = page.locator(".tv-frame").first();
  await expect(frame.locator(".tv-root")).toBeVisible({ timeout: 20_000 });
  // By default what does not fit moves slowly, with a stop at each end, rather than being cut (config.ts, 7.12.2026).
  await expect(frame.locator('[data-scrolling="pause"]').first()).toBeVisible();

  await page.getByRole("tab", { name: "פריסה" }).click();
  await expect(page.getByRole("radio", { name: "גלילה עם עצירות" })).toBeChecked();
  // The daf yomi's cards fill their frame; they never scroll.
  await expect(frame.locator('[data-block="learning"] [data-scrolling]')).toHaveCount(0);

  await page.getByRole("radio", { name: "וילון רציף" }).click();
  await expect(frame.locator('[data-scrolling="loop"]').first()).toBeVisible();
  await expect(frame.locator(".tv-autoscroll-copy.is-echo").first()).toBeAttached();

  await page.getByRole("radio", { name: "בלי גלילה" }).click();
  await expect(frame.locator("[data-scrolling]")).toHaveCount(0);
  await expectNotFrozen(page, "overflow");
});
