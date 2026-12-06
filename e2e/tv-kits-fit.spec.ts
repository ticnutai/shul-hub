import { test, expect } from "@playwright/test";
/**
 * Every kit - the built-in ones and those of the shared catalogue - on the
 * TV, with hard data (a long minyan, a long shiur with its rabbi, both "הבא"),
 * in the morning, in the afternoon and on the longest day of the year for the
 * day's lines (Rosh Chodesh Tevet in Chanukah): no word stands outside its
 * frame (7.12.2026). Cut short with "..." inside the frame is counted apart.
 * The kits' own fitting: useFitList, FitWrap, Notices, useFitLine (elementData).
 * Long: KITS_FIT_FILTER=<kit id> runs one kit.
 */

import { readFileSync } from "node:fs";
import { serveEditor } from "./support/tvEditor";
import { BUILTIN_DESIGNS, applyDesign } from "../src/tv/designs";
import { DEFAULT_TV_CONFIG, normalizeTvConfig } from "../src/tv/config";
import { readOccasions } from "../src/tv/occasions";
import { parseSharedCatalog } from "../src/tv/sharedCatalog";

const all = JSON.parse(readFileSync("e2e/support/fitFixture.json", "utf8"));
const catalog = parseSharedCatalog(JSON.parse(readFileSync("public/new-shul-catalog.json", "utf8")));
const kits: { name: string; config: () => unknown }[] = [
  ...BUILTIN_DESIGNS.map((d) => ({ name: `מובנית ${d.id}`, config: () => applyDesign(structuredClone(DEFAULT_TV_CONFIG), d) })),
  ...catalog.designs.map((d) => ({ name: `קטלוג ${d.id}`, config: () => applyDesign(structuredClone(DEFAULT_TV_CONFIG), d) })),
];
test.use({ viewport: { width: 960, height: 540 }, deviceScaleFactor: 2 });
test.describe.configure({ mode: "parallel" });
test.skip(({ isMobile }) => isMobile, "the TV board, once");
const ONLY = process.env.KITS_FIT_FILTER;
// An ordinary day, morning and afternoon; and the longest lines of the year - Rosh Chodesh Tevet in Chanukah - with the board itself on the wall (its occasions off).
const WHEN = [["2026-12-15", "08:00"], ["2026-12-15", "16:10"], ["2026-12-10", "13:00"]] as const;
for (const k of kits) for (const [day, hm] of WHEN) {
  if (ONLY && !k.name.includes(ONLY)) continue;
  test(`${k.name} ${day} ${hm}`, async ({ page }) => {
    test.setTimeout(60_000);
    const cfg: any = JSON.parse(JSON.stringify(k.config()));
    if (day === "2026-12-10") cfg.occasions = readOccasions(normalizeTvConfig(cfg)).map((o) => ({ ...o, enabled: false }));
    await serveEditor(page, cfg, { occasionsAsTheyAre: true });
    await page.route("**/rest/v1/**", (route) => {
      const table = new URL(route.request().url()).pathname.split("/").pop()!;
      if (route.request().method() !== "GET") return route.fallback();
      if (table === "settings") return route.fulfill({ json: all.settings });
      if (["minyanim", "minyan_categories", "shiurim"].includes(table)) return route.fulfill({ json: all[table] });
      return route.fallback();
    });
    await page.addInitScript((t) => {
      const shift = t - Date.now(); const R = Date;
      class D extends R { constructor(...a: any[]) { super(...(a.length ? a : [R.now() + shift]) as []); } static now() { return R.now() + shift; } }
      (globalThis as any).Date = D;
    }, Date.parse(`${day}T${hm}:00+02:00`));
    await page.addInitScript(() => localStorage.setItem("shul-tv-community", JSON.stringify({ id: "community-1", slug: "main", name: "בית הכנסת" })));
    await page.goto("/index-tv.html");
    await page.locator(".tv-page.is-front").first().waitFor({ timeout: 30_000 });
    await page.waitForTimeout(3000);
    const res = await page.evaluate(() => {
      const out: string[] = [];
      const front = document.querySelector(".tv-page.is-front")!;
      const els = [...front.querySelectorAll<HTMLElement>("[data-element-id]")].filter((el) => el.querySelector("[data-content-binding]"));
      for (const el of els) {
        const box = el.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) continue;
        const id = el.dataset.elementId!;
        const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent?.trim()) continue;
          // A notice moving in its frame (AutoScroll): its window is what must stay inside.
          const mover = (n.parentElement as HTMLElement | null)?.closest<HTMLElement>(".tv-autoscroll");
          if (mover) { const v = mover.getBoundingClientRect(); if (v.left < box.left - 3 || v.right > box.right + 3 || v.top < box.top - 3 || v.bottom > box.bottom + 3) out.push(`${id}: חלון הגלילה יוצא`); continue; }
          // Each run of visible letters: spaces kept at a line's end (pre-wrap) hang past it, unseen.
          const rects: DOMRect[] = [];
          for (const m of n.textContent.matchAll(/\S+/g)) { const range = document.createRange(); range.setStart(n, m.index!); range.setEnd(n, m.index! + m[0].length); rects.push(...range.getClientRects()); }
          for (const r of rects) {
            if (r.width < 1) continue;
            if (r.left < box.left - 3 || r.right > box.right + 3 || r.top < box.top - 3 || r.bottom > box.bottom + 3) { out.push(`${id}: "${n.textContent.trim().slice(0, 25)}" יוצא`); break; }
          }
        }
        for (const cut of el.querySelectorAll<HTMLElement>("*"))
          if (getComputedStyle(cut).textOverflow === "ellipsis" && cut.scrollWidth > cut.clientWidth + 1) out.push(`${id}: "${cut.textContent?.slice(0, 25)}" נקטע`);
      }
      // The boards of the older layouts: every word inside its panel.
      let panels = 0;
      if (!els.length) for (const panel of front.querySelectorAll<HTMLElement>(".tv-panel")) {
        const box = panel.getBoundingClientRect();
        if (box.width < 4 || box.height < 4) continue;
        panels++;
        const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT);
        for (let n = walker.nextNode(); n; n = walker.nextNode()) {
          if (!n.textContent?.trim()) continue;
          if ((n.parentElement as HTMLElement | null)?.closest(".tv-autoscroll")) continue;
          // Ended with "..." inside its frame: cut short, not out of it - counted apart.
          let up: HTMLElement | null = n.parentElement; let ellipsis = false;
          while (up && up !== panel) { if (getComputedStyle(up).textOverflow === "ellipsis" && up.scrollWidth > up.clientWidth) { ellipsis = true; break; } up = up.parentElement; }
          if (ellipsis) { out.push(`נקטע בשלוש נקודות (בתוך המסגרת): "${n.textContent.trim().slice(0, 25)}"`); continue; }
          if (getComputedStyle(n.parentElement!).visibility === "hidden") continue;
          for (const m of n.textContent.matchAll(/\S+/g)) {
            const range = document.createRange(); range.setStart(n, m.index!); range.setEnd(n, m.index! + m[0].length);
            for (const r of range.getClientRects()) if (r.width >= 1 && (r.left < box.left - 3 || r.right > box.right + 3 || r.top < box.top - 3 || r.bottom > box.bottom + 3)) out.push(`לוח ${panel.className.slice(0, 40)}: "${n.textContent.trim().slice(0, 25)}" יוצא`);
          }
        }
      }
      return { n: els.length || -panels, out: [...new Set(out)] };
    });
    // Cut short with "..." inside the frame is not out of it; anything else is.
    expect(res.out.filter((x) => !x.startsWith("נקטע בשלוש נקודות"))).toEqual([]);
  });
}
