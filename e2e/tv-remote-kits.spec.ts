import { test, expect } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG } from "../src/tv/config";
import { wearForOccasion } from "../src/tv/occasionDesign";

/**
 * Kits from the remote (remoteKits.ts, ScreenMenu): on Chanukah the menu
 * offers Chanukah's kits, the one worn marked; in the editor the gabbai stars
 * up to five kits for the remote on an ordinary day.
 */
test.skip(({ isMobile }) => isMobile, "the TV and the editor, once");

test("on Chanukah the remote's menu offers Chanukah's kits", async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 960, height: 540 });
  const kit = (id: string) => BUILTIN_DESIGNS.find((d) => d.id === id)!;
  const c = wearForOccasion(applyDesign(structuredClone(DEFAULT_TV_CONFIG), kit("d_room_woodarches")), "cal:chanukah", kit("d_room_hanukkahvelvet"));
  await serveEditor(page, JSON.parse(JSON.stringify(c)), { occasionsAsTheyAre: true });
  // The second day of Chanukah 5787, in the morning.
  await page.addInitScript((t) => {
    const shift = t - Date.now();
    const R = Date;
    class D extends R {
      constructor(...a: unknown[]) {
        super(...((a.length ? a : [R.now() + shift]) as []));
      }
      static now() {
        return R.now() + shift;
      }
    }
    (globalThis as unknown as { Date: DateConstructor }).Date = D as unknown as DateConstructor;
  }, Date.parse("2026-12-07T11:00:00+02:00"));
  await page.addInitScript(() => localStorage.setItem("shul-tv-community", JSON.stringify({ id: "community-1", slug: "main", name: "בית הכנסת" })));
  await page.goto("/index-tv.html");
  await page.locator(".tv-page.is-front").first().waitFor();
  await page.keyboard.press("ArrowDown");
  const look = page.getByTestId("screen-menu-look");
  await expect(look).toContainText("ערכה לחנוכה");
  const names = await look.locator(".tv-menu-look-name").allInnerTexts();
  for (const n of ["קטיפה וזהב", "אבן ירושלמית", "לילה כחול", "חנוכיית זהב"]) expect(names.some((x) => x.includes(n))).toBe(true);
  // Only Chanukah's, named without the day's name the row already says.
  expect(names.some((x) => /שבת|ראש חודש/.test(x))).toBe(false);
  expect(names.some((x) => x.startsWith("חנוכה —"))).toBe(false);
  await expect(look.locator(".tv-menu-look.is-current")).toContainText("קטיפה וזהב");
});

test("the editor stars kits for the remote, up to five", async ({ page }) => {
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1600, height: 1000 });
  const server = await serveEditor(page, JSON.parse(JSON.stringify(DEFAULT_TV_CONFIG)));
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("button", { name: "פתיחת הכול" }).first().click();
  const tile = page.locator('[data-design-id="d_room_hanukkahstone"]').first();
  await tile.getByRole("button", { name: "☆ לשלט" }).click();
  await expect(tile.getByRole("button", { name: "★ בשלט (1)" })).toBeVisible();
  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  expect((server.saved() as { remoteFavorites: string[] }).remoteFavorites).toEqual(["d_room_hanukkahstone"]);
});
