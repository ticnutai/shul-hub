import { expect, test } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { applyDesign } from "../src/tv/designs";
import { PREMIUM_DESIGNS } from "../src/tv/premiumDesigns";
import { DEFAULT_TV_CONFIG, normalizeTvConfig } from "../src/tv/config";

/**
 * Words written by hand on the board ("שבת שלום", as נתיב מאיר's board had
 * them, 18.12.2026), chosen: the panel by the board asks "מה מוצג כאן" - the
 * parasha now, taking turns with the daf yomi - and "טקסט קבוע" brings the
 * words back.
 */
test("a text chosen on the board becomes live content that takes turns, and the words written by hand again", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 1000 });
  const kit = PREMIUM_DESIGNS.find((d) => d.id === "d_premium_luminous-ivory")!;
  const start = JSON.parse(JSON.stringify(applyDesign(structuredClone(DEFAULT_TV_CONFIG), kit)));
  const words = (start.elements as { id: string; binding?: string; text: string; name: string }[]).find((e) => e.binding === "parasha")!;
  Object.assign(words, { binding: undefined, text: "שבת שלום", name: "שבת שלום" });
  delete (words as { binding?: string }).binding;
  const server = await serveEditor(page, start);
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("tab", { name: "עיצוב", exact: true }).click();

  await page.getByLabel("שכבות החלקים", { exact: true }).getByRole("button", { name: "שבת שלום", exact: true }).first().click();
  const panel = page.getByTestId("part-context-panel");
  const shown = panel.getByTestId("shown-here");
  await expect(shown).toBeVisible();
  await shown.getByRole("combobox", { name: "מה מוצג כאן" }).selectOption("parasha");
  // Live now: the panel is on its content, with its turns.
  await expect(panel.getByTestId("shown-here").getByRole("combobox", { name: "מה מוצג כאן" })).toHaveValue("parasha");
  await panel.getByTestId("shown-here").getByRole("combobox", { name: "הוספת תוכן שמתחלף בתורות" }).selectOption("dafYomi");
  await expect(panel.getByTestId("shown-here").getByRole("button", { name: "בלי דף יומי בתורות" })).toBeVisible();

  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  const saved = normalizeTvConfig(server.saved()).elements.find((e) => e.id === words.id)!;
  expect(saved.binding).toBe("parasha");
  expect(saved.alternates).toEqual(["dafYomi"]);

  // And back: the words written by hand, as they were.
  await panel.getByTestId("shown-here").getByRole("combobox", { name: "מה מוצג כאן" }).selectOption("");
  await expect(panel.getByTestId("shown-here").getByRole("combobox", { name: "מה מוצג כאן" })).toHaveValue("");
  const writes = server.writes();
  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(writes);
  const back = normalizeTvConfig(server.saved()).elements.find((e) => e.id === words.id)!;
  expect(back.binding).toBeUndefined();
  expect(back.text).toBe("שבת שלום");
  expect(errors).toEqual([]);
});

/**
 * The middle frame clicked on the board, as the gabbai does: each line of it
 * its own choice, named by its place - the parasha in the upper, taking turns
 * with the daf yomi, the Hebrew date in the lower.
 */
test("the middle frame clicked on the board: a choice for each of its lines", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(90_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 1000 });
  const kit = PREMIUM_DESIGNS.find((d) => d.id === "d_premium_luminous-ivory")!;
  const start = JSON.parse(JSON.stringify(applyDesign(structuredClone(DEFAULT_TV_CONFIG), kit)));
  const els = start.elements as { id: string; binding?: string; text: string }[];
  const upper = els.find((e) => e.binding === "parasha")!, lower = els.find((e) => e.binding === "date")!;
  Object.assign(upper, { text: "שבת שלום" }); delete upper.binding;
  Object.assign(lower, { text: "ברוכים הבאים" }); delete lower.binding;
  const server = await serveEditor(page, start);
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("button", { name: /עריכה ישירה בלוח/ }).first().click();
  await page.locator("[data-board-preview]").getByText("שבת שלום", { exact: true }).first().click();
  const panel = page.getByTestId("part-context-panel");
  await expect(panel.getByTestId("shown-here")).toHaveCount(2);
  await panel.getByRole("combobox", { name: "מה מוצג בשורה העליונה" }).selectOption("parasha");
  await panel.getByRole("combobox", { name: "הוספת תוכן שמתחלף בתורות בשורה העליונה" }).selectOption("dafYomi");
  // The lower line is still there, its words its own - not made the heading of the parasha.
  await expect(panel.getByRole("combobox", { name: "מה מוצג בשורה התחתונה" })).toHaveValue("");
  await panel.getByRole("combobox", { name: "מה מוצג בשורה התחתונה" }).selectOption("date");
  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  const saved = normalizeTvConfig(server.saved()).elements;
  expect(saved.find((e) => e.id === upper.id)).toMatchObject({ binding: "parasha", alternates: ["dafYomi"] });
  expect(saved.find((e) => e.id === lower.id)).toMatchObject({ binding: "date", text: "ברוכים הבאים" });
  expect(errors).toEqual([]);
});
