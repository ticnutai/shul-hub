import { describe, expect, it } from "vitest";
import { normalizeElements, newElement, safeImage } from "./elements";
import { HERO_IMAGE } from "@community/lib/homeHero";

const cloud = "https://c--98edffe8-1f40-451c-8059-db50a3d69f83-prod.lovable.cloud/storage/v1/object/public/community-media/tv/42d1b608-3553-4e3e-aac0-9657a451714b.jpg";
const old = "https://abcdefghijabcdefghij.supabase.co/storage/v1/object/public/community-media/tv/a.png";

describe("a picture of the synagogue's own storage, on either of its addresses", () => {
  it("is kept in a part of the board - it was wiped on the cloud's address, and the part stood empty", () => {
    expect(safeImage(cloud)).toBe(true);
    expect(safeImage(old)).toBe(true);
    const [e] = normalizeElements([{ ...newElement("image"), id: "p", image: cloud }]);
    expect(e.image).toBe(cloud);
  });
  it("and on the home page's strip; never another site, nor another of the storage's boxes", () => {
    expect(HERO_IMAGE.test(cloud)).toBe(true);
    expect(safeImage("https://evil.example.com/storage/v1/object/public/community-media/x.png")).toBe(false);
    expect(safeImage(cloud.replace("community-media", "private"))).toBe(false);
    expect(safeImage(`${cloud}"onerror`)).toBe(false);
  });
});
