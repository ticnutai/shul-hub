import { test, expect } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG } from "../src/tv/config";
import { addPage, setPage } from "../src/tv/partPages";
/**
 * What shows while an occasion is on (alongside.ts): its page alone by
 * default; or its page and the board's pages ticked - one, several, all
 * ("בחר הכל"); and "נקה הכל" is its page alone again.
 */
test("an occasion's page alone by default, or with the board's pages ticked", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  // A board of parts with three pages.
  const kit = applyDesign(structuredClone(DEFAULT_TV_CONFIG), BUILTIN_DESIGNS.find((d) => d.id === "d_room_woodarches")!);
  const three = addPage(addPage(kit, 0).config, 0).config;
  const named = setPage(setPage(setPage(three, 0, { name: "תפילות וזמנים" }), 1, { name: "הודעות הקהילה" }), 2, { name: "שיעורים" });
  const server = await serveEditor(page, JSON.parse(JSON.stringify(named)), { occasionsAsTheyAre: true });
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("tab", { name: "מועדים" }).click();
  const row = page.getByTestId("occasions").locator('li[data-occasion="cal:chanukah"]');
  await row.getByRole("button", { name: "הגדרות" }).click();
  const dialog = page.getByTestId("occasion-dialog");
  await expect(dialog.getByRole("radio", { name: "רק מסך המועד" })).toBeChecked();
  await dialog.getByRole("radio", { name: "מסך המועד ועמודים מהלוח" }).check();
  const picker = dialog.getByTestId("occasion-alongside");
  await expect(picker).toBeVisible();
  await picker.getByRole("checkbox", { name: "שיעורים" }).uncheck();
  await picker.getByRole("button", { name: "נקה הכל" }).click();
  await expect(dialog.getByRole("radio", { name: "רק מסך המועד" })).toBeChecked();
  await dialog.getByRole("radio", { name: "מסך המועד ועמודים מהלוח" }).check();
  await picker.getByRole("checkbox", { name: "הודעות הקהילה" }).uncheck();
  await page.keyboard.press("Escape");
  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  const saved = server.saved() as { occasions: { id: string; display: string; alongside?: string[] }[] };
  const chanukah = saved.occasions.find((o) => o.id === "cal:chanukah")!;
  // Prayers and shiurim beside Chanukah; not the notices.
  expect([chanukah.display, chanukah.alongside]).toEqual(["turns", ["page1", "page3"]]);
});
