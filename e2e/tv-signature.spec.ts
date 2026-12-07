import { test, expect } from "@playwright/test";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG } from "../src/tv/config";
/**
 * The synagogue's signature on every page (signature.ts, the gabbai of אפי
 * קפיטל, 7.12.2026): turned on in the editor's "תוכן", it stands on the
 * preview - בס״ד, the logo of קרובים, the rabbi's card with a code that
 * dials his phone - and is saved on the board itself.
 */
test("the signature turned on in the editor: on the preview, and saved on the board", async ({ page, isMobile }) => {
  test.skip(isMobile, "the editor is for a desktop screen");
  test.setTimeout(120_000);
  await page.setViewportSize({ width: 1500, height: 1000 });
  const kit = applyDesign(structuredClone(DEFAULT_TV_CONFIG), BUILTIN_DESIGNS.find((d) => d.id === "d_room_woodarches")!);
  const server = await serveEditor(page, JSON.parse(JSON.stringify(kit)));
  await page.goto("/e2e/harness/editor.html");
  await page.getByRole("tab", { name: "תוכן" }).click();
  const settings = page.getByTestId("signature-settings");
  await expect(page.getByTestId("tv-signature")).toHaveCount(0);
  await settings.getByRole("switch", { name: "חתימה בכל עמוד" }).click();
  await expect(page.getByTestId("tv-signature-bsd").first()).toHaveText("בס״ד");
  await expect(page.getByTestId("tv-signature-logo").first()).toHaveAttribute("src", "/new-shul-assets/afi-capital-logo-gold.png");
  await expect(page.getByTestId("tv-signature-card").first()).toContainText("הרב חיים אושרי");
  await expect(page.getByTestId("tv-signature-qr").first()).toHaveAttribute("data-dial", "tel:+972546473461");
  await settings.getByRole("radio", { name: "מימין" }).click();
  await expect(page.getByTestId("tv-signature-card").first()).toHaveAttribute("data-place", "right");
  await page.getByRole("button", { name: /שמור ושדר/ }).first().click();
  await expect.poll(() => server.writes()).toBeGreaterThan(0);
  const saved = server.saved() as { signature: { enabled: boolean; cardPlace: string } };
  expect(saved.signature).toMatchObject({ enabled: true, cardPlace: "right" });
});
