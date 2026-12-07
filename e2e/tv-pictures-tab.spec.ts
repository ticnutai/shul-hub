import { expect, test, type Page } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG } from "../src/tv/config";

/**
 * The pictures tab (PicturesTab, the gabbai of אפי קפיטל, 7.12.2026): a new
 * screen of pictures, pictures added several at once, chosen and deleted,
 * all of them deleted; the collage and the frame chosen, the screen on the
 * preview; saved on the board. Nothing leaves this machine: the storage
 * answers here, with a small picture.
 */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAEUlEQVR4nGM4YKmNFTFQTwIANG0kgXSMqj4AAAAASUVORK5CYII=", "base64");
const files = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ name: `תמונה ${from + i}.png`, mimeType: "image/png", buffer: PNG }));

async function storage(page: Page) {
  let n = 0;
  await page.route("**/storage/v1/**", async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    n += 1;
    const path = new URL(req.url()).pathname.split("/object/")[1] ?? `community-media/test-${n}.png`;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ Key: path, Id: `id-${n}` }) });
  });
}

test("a screen of pictures: added, chosen and deleted, all deleted; a collage in gold frames on the preview; saved", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 1300 });
  await storage(page);
  const kit = applyDesign(structuredClone(DEFAULT_TV_CONFIG), BUILTIN_DESIGNS.find((d) => d.id === "d_room_woodarches")!);
  const server = await serveEditor(page, JSON.parse(JSON.stringify(kit)));
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("tab", { name: "תמונות", exact: true }).click();
  await page.getByTestId("pictures-new-screen").click();
  const grid = page.getByTestId("picture-grid");
  await grid.getByLabel("הוספת תמונות למסך", { exact: true }).setInputFiles(files(3));
  await expect(grid.getByTestId("picture-tile")).toHaveCount(3);

  // Two chosen, deleted together.
  await grid.getByRole("button", { name: "בחירת תמונה 1", exact: true }).click();
  await grid.getByRole("button", { name: "בחירת תמונה 2", exact: true }).click();
  await grid.getByRole("button", { name: /מחיקת הנבחרות \(2\)/ }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "מחיקה" }).click();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(1);

  // Four of them, two by two in gold frames, on the preview.
  await grid.getByLabel("הוספת תמונות למסך", { exact: true }).setInputFiles(files(3, 4));
  await expect(grid.getByTestId("picture-tile")).toHaveCount(4);
  const look = page.getByTestId("gallery-look");
  await look.getByRole("radio", { name: "ארבע (2 × 2)" }).click();
  await look.getByRole("radio", { name: "מסגרת זהב" }).click();
  await page.getByRole("button", { name: "הצגה בתצוגה המקדימה" }).click();
  const stage = page.getByTestId("tv-gallery").first();
  await expect(stage).toBeVisible();
  await expect(stage).toHaveAttribute("data-layout", "four");
  await expect(stage.locator(".tv-gallery-cell.is-frame-gold")).toHaveCount(4);
  if (process.env.PICTURES_SHOT) {
    await page.waitForTimeout(1200);
    await stage.screenshot({ path: `${process.env.PICTURES_SHOT}-preview.png` });
    await page.locator("#pictures-editor").screenshot({ path: `${process.env.PICTURES_SHOT}-editor.png` });
    await page.locator("#pictures-look").screenshot({ path: `${process.env.PICTURES_SHOT}-look.png` });
  }

  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  const saved = server.saved() as { galleries: { layout: string; frame: string; pictures: unknown[] }[] };
  expect(saved.galleries).toHaveLength(1);
  expect(saved.galleries[0]).toMatchObject({ layout: "four", frame: "gold" });
  expect(saved.galleries[0].pictures).toHaveLength(4);

  // All of them at once: the screen stays, empty.
  await grid.getByRole("button", { name: "מחק הכל" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "מחק הכל" }).click();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(0);
  expect(errors).toEqual([]);
});
