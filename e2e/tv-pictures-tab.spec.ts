import { expect, test, type Page } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG } from "../src/tv/config";

/**
 * The pictures tab (PicturesTab, the gabbai of אפי קפיטל, 7.12.2026): a new
 * screen of pictures, pictures added several at once, chosen and deleted,
 * all of them deleted; the collage and a frame other than the first one
 * chosen, the screen on the preview; saved on the board. Nothing leaves this machine: the storage
 * answers here, with a small picture.
 */
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAgAAAAECAIAAAA8r+mnAAAAEUlEQVR4nGM4YKmNFTFQTwIANG0kgXSMqj4AAAAASUVORK5CYII=", "base64");
const files = (n: number, from = 1) => Array.from({ length: n }, (_, i) => ({ name: `תמונה ${from + i}.png`, mimeType: "image/png", buffer: PNG }));

async function storage(page: Page) {
  let n = 0;
  let gate: Promise<void> | null = null;
  let reached: (() => void) | null = null;
  await page.route("**/storage/v1/**", async (route) => {
    const req = route.request();
    if (req.method() === "GET") return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (gate) {
      reached?.();
      await gate;
    }
    n += 1;
    const path = new URL(req.url()).pathname.split("/object/")[1] ?? `community-media/test-${n}.png`;
    return route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ Key: path, Id: `id-${n}` }) });
  });
  return {
    /** Uploads wait for `release`, as a batch of phone photos takes seconds; `reached` - one is waiting. */
    hold() {
      let open!: () => void;
      gate = new Promise<void>((r) => (open = r));
      const waiting = new Promise<void>((r) => (reached = r));
      return { reached: waiting, release: () => { gate = null; open(); } };
    },
  };
}

test("a screen of pictures: added, chosen and deleted, all deleted; a collage in wood frames on the preview; saved", async ({ page, isMobile }) => {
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
  // One picture is said as one, not "1 תמונות".
  // (The note starts with the count; "תמונה אחת" after it is the name of the one-picture layout.)
  await expect(page.getByTestId("pictures-screens").getByText(/^תמונה אחת · /)).toBeVisible();

  // Four of them, two by two in wood frames, on the preview. A new screen starts
  // in gold: a frame chosen is one other than that, or the choice is not tested.
  await grid.getByLabel("הוספת תמונות למסך", { exact: true }).setInputFiles(files(3, 4));
  await expect(grid.getByTestId("picture-tile")).toHaveCount(4);
  const look = page.getByTestId("gallery-look");
  await look.getByRole("radio", { name: "ארבע (2 × 2)" }).click();
  await look.getByRole("radio", { name: "מסגרת עץ" }).click();
  await page.getByRole("button", { name: "הצגה בתצוגה המקדימה" }).click();
  const stage = page.getByTestId("tv-gallery").first();
  await expect(stage).toBeVisible();
  await expect(stage).toHaveAttribute("data-layout", "four");
  await expect(stage.locator(".tv-gallery-cell.is-frame-wood")).toHaveCount(4);
  await expect(stage.locator(".tv-gallery-cell.is-frame-gold")).toHaveCount(0);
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
  expect(saved.galleries[0]).toMatchObject({ layout: "four", frame: "wood" });
  expect(saved.galleries[0].pictures).toHaveLength(4);

  // All of them at once: the screen stays, empty.
  await grid.getByRole("button", { name: "מחק הכל" }).click();
  await page.getByRole("alertdialog").getByRole("button", { name: "מחק הכל" }).click();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("a picture replaced, moved and captioned, a screen turned off; an occasion's pictures and the old slideshow edited there too; the way from תוכן", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(120_000);
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));
  await page.setViewportSize({ width: 1600, height: 1300 });
  const store = await storage(page);
  const pic = (n: number) => `https://abcdefghijabcdefghij.supabase.co/storage/v1/object/public/community-media/tv/p${n}.png`;
  const kit = applyDesign(structuredClone(DEFAULT_TV_CONFIG), BUILTIN_DESIGNS.find((d) => d.id === "d_room_woodarches")!);
  const start = JSON.parse(JSON.stringify({
    ...kit,
    galleries: [
      { id: "g_test1", name: "אירועים", enabled: true, pictures: [{ url: pic(1) }, { url: pic(2) }, { url: pic(3) }], seconds: 8, layout: "one", frame: "gold", fit: "contain", ground: "blur", title: "", captions: true, days: "weekdays", motion: true },
      { id: "g_test2", name: "שמחות", enabled: true, pictures: [{ url: pic(4) }, { url: pic(5) }], seconds: 8, layout: "one", frame: "gold", fit: "contain", ground: "blur", title: "", captions: true, days: "weekdays", motion: true },
    ],
    // A built-in design first, as an occasion of the calendar starts: it takes one of the twelve places.
    occasions: [{ id: "o_chpics1", name: "חנוכה · תמונות", enabled: true, when: { type: "calendar", key: "chanukah" }, window: "day", display: "turns", banner: false, overlap: "separate", seconds: 10, elements: ["title", "pictures"], blocks: [], items: [], pictures: ["style:0", pic(7), pic(8)], uploads: [pic(7), pic(8)], pictureSeconds: 8, design: null, designOn: "screen", screen: null, title: null }],
    slideshow: { images: [{ url: pic(30) }], secondsPerImage: 8 },
  }));
  const server = await serveEditor(page, start);
  await page.goto("/e2e/harness/editor.html");

  // From תוכן: the way to the pictures tab.
  await page.getByRole("tab", { name: "תוכן", exact: true }).click();
  await page.getByRole("button", { name: "ללשונית התמונות" }).click();
  await expect(page.getByTestId("pictures-screens")).toBeVisible();

  const grid = page.getByTestId("picture-grid");
  const srcs = () => grid.getByTestId("picture-tile").locator("img").evaluateAll((imgs) => imgs.map((i) => (i as HTMLImageElement).src.split("/").pop()));
  await expect.poll(srcs).toEqual(["p1.png", "p2.png", "p3.png"]);
  // A picture chosen here is not chosen in the next screen opened: "delete
  // those chosen" there deleted pictures never chosen in it.
  const cards = page.getByTestId("pictures-screens");
  await grid.getByRole("button", { name: "בחירת תמונה 1", exact: true }).click();
  await cards.getByRole("button", { name: /^שמחות/ }).click();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(2);
  await expect(grid.getByRole("button", { name: "בחירת תמונה 1", exact: true })).toHaveAttribute("aria-pressed", "false");
  await expect(grid.getByRole("button", { name: /מחיקת הנבחרות/ })).toBeDisabled();
  await cards.getByRole("button", { name: /^אירועים/ }).click();
  await expect.poll(srcs).toEqual(["p1.png", "p2.png", "p3.png"]);
  // Moved: the first one after the second.
  await grid.getByTestId("picture-tile").nth(0).getByRole("button", { name: "הזזה שמאלה" }).click();
  await expect.poll(srcs).toEqual(["p2.png", "p1.png", "p3.png"]);
  // Replaced: the third one by a new upload, in its place.
  await grid.getByTestId("picture-tile").nth(2).getByRole("button", { name: "החלפת התמונה" }).click();
  await grid.getByLabel("תמונה במקום", { exact: true }).setInputFiles(files(1, 9));
  await expect.poll(async () => (await srcs())[2]).not.toBe("p3.png");
  await expect(grid.getByTestId("picture-tile")).toHaveCount(3);
  // A caption, and one picture filling its frame - given while another picture
  // is on its way up, and not undone when it lands.
  const held = store.hold();
  await grid.getByLabel("הוספת תמונות למסך", { exact: true }).setInputFiles(files(1, 15));
  await held.reached;
  await grid.getByLabel("כיתוב לתמונה 1", { exact: true }).fill("הדלקת נרות");
  await grid.getByLabel("התאמה למסגרת, תמונה 1", { exact: true }).selectOption("cover");
  held.release();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(4);
  await expect(grid.getByLabel("כיתוב לתמונה 1", { exact: true })).toHaveValue("הדלקת נרות");
  await page.getByRole("switch", { name: "מסך התמונות מוצג בלוח" }).click();
  // Turned off, it is not on the preview either - and the button says so.
  await page.getByRole("button", { name: "הצגה בתצוגה המקדימה" }).click();
  await expect(page.getByText(/המסך כבוי, ולכן הוא לא מוצג/)).toBeVisible();

  // The occasion's pictures: one more added, one deleted.
  await cards.getByRole("button", { name: /^חנוכה · תמונות/ }).click();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(2);
  // The built-in design keeps its place: eleven are left for the uploads.
  await expect(grid.getByText("2 מתוך 11")).toBeVisible();
  await grid.getByLabel("הוספת תמונות למסך", { exact: true }).setInputFiles(files(1, 20));
  await expect(grid.getByTestId("picture-tile")).toHaveCount(3);
  await grid.getByTestId("picture-tile").nth(0).getByRole("button", { name: "מחיקת התמונה" }).click();
  await expect(grid.getByTestId("picture-tile")).toHaveCount(2);

  // The old slideshow: its time for each picture, and a caption.
  await cards.getByRole("button", { name: /^מצגת התמונות/ }).click();
  await grid.getByLabel("כיתוב לתמונה 1", { exact: true }).fill("קידוש");
  await page.getByRole("button", { name: "הגדלת זמן לתמונה במצגת" }).click();
  await expect(page.getByRole("spinbutton", { name: "זמן לתמונה במצגת" })).toHaveValue("9 שניות");

  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  const saved = server.saved() as {
    galleries: { enabled: boolean; pictures: { url: string; caption?: string; fit?: string }[] }[];
    occasions: { id: string; pictures: string[]; uploads: string[] }[];
    slideshow: { images: { url: string; caption?: string }[]; secondsPerImage: number };
  };
  const g = saved.galleries[0];
  expect(g.enabled).toBe(false);
  expect(g.pictures.map((p) => p.url.split("/").pop())).toEqual(["p2.png", "p1.png", expect.not.stringMatching(/p3/), expect.any(String)]);
  expect(g.pictures[0]).toMatchObject({ caption: "הדלקת נרות", fit: "cover" });
  const o = saved.occasions.find((x) => x.id === "o_chpics1")!;
  expect(o.pictures).toHaveLength(3);
  expect(o.pictures[0]).toBe("style:0");
  expect(o.pictures).not.toContain(pic(7));
  expect(o.uploads).not.toContain(pic(7));
  expect(saved.slideshow).toMatchObject({ secondsPerImage: 9, images: [{ url: pic(30), caption: "קידוש" }] });
  expect(errors).toEqual([]);
});
