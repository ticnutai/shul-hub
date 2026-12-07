import { describe, expect, it } from "vitest";
import { clearForSignature, dialLink, normalizeSignature, signatureZones } from "./signature";
import { DEFAULT_TV_CONFIG, normalizeTvConfig } from "./config";

const on = normalizeSignature({ enabled: true });
const text = (id: string, x: number, y: number, width: number, height: number): { id: string; kind: string; name: string; x: number; y: number; width: number; height: number; hidden?: boolean; binding?: string } => ({ id, kind: "text", name: id, x, y, width, height });

describe("the synagogue's signature on every page", () => {
  it("is off on a board that did not ask for it; on, the rabbi of קרובים and his phone", () => {
    expect(DEFAULT_TV_CONFIG.signature.enabled).toBe(false);
    expect(normalizeTvConfig({}).signature.enabled).toBe(false);
    expect(on).toMatchObject({ enabled: true, bsd: true, logo: "/new-shul-assets/afi-capital-logo-gold.png", card: true, topic: "לכל נושא של יהדות", name: "הרב חיים אושרי", phone: "054-647-3461", cardPlace: "left" });
    expect(normalizeTvConfig({ signature: { enabled: true, logo: "javascript:x", cardPlace: "up" } }).signature).toMatchObject({ logo: "/new-shul-assets/afi-capital-logo-gold.png", cardPlace: "left" });
    expect(normalizeSignature({ enabled: true, logo: null }).logo).toBeNull();
  });

  it("in a strip along the foot, the card makes no room on the page: the page itself is drawn shorter above it", () => {
    const strip = normalizeSignature({ enabled: true, cardPlace: "strip" });
    expect(strip.cardPlace).toBe("strip");
    expect(signatureZones(strip)).toEqual([[87.5, 0, 12.5, 13]]);
    const [line] = clearForSignature([text("line", 10, 92, 80, 5)], strip);
    expect(line).toMatchObject({ x: 10, width: 80 });
  });

  it("the code to scan dials the number in full", () => {
    expect(dialLink("054-647-3461")).toBe("tel:+972546473461");
    expect(dialLink("+972 54 647 3461")).toBe("tel:+972546473461");
    expect(dialLink("12")).toBeNull();
  });

  it("stands in the top corner on the right and at the foot on the left", () => {
    expect(signatureZones(on)).toEqual([[87.5, 0, 12.5, 13], [0, 85.5, 19, 14.5]]);
    expect(signatureZones({ ...on, enabled: false })).toEqual([]);
  });

  it("the page makes room: a line along the foot begins after the card, kept centred; a logo in the corner moves beside it", () => {
    const [line, logo, prayers, wall] = clearForSignature(
      [
        text("line", 10, 92, 80, 5),
        { id: "logo", kind: "image", name: "לוגו", x: 88, y: 3, width: 8, height: 6 },
        text("prayers", 70, 20, 25, 60),
        { id: "wall", kind: "image", name: "רקע המקור", x: 0, y: 0, width: 100, height: 100 },
      ],
      on,
    );
    expect(line.x).toBeCloseTo(19.6);
    expect(line.x + line.width).toBeCloseTo(80.4);
    expect(logo.x).toBeCloseTo(78.9);
    expect(prayers).toMatchObject({ x: 70, width: 25 });
    expect(wall).toMatchObject({ x: 0, width: 100 });
  });

  it("the board's own logos in the corner give way to the signature's logo, not one more beside it", () => {
    const [own] = clearForSignature([{ ...text("own", 86, 2, 12, 7), binding: "logos" }], on);
    expect(own.hidden).toBe(true);
    const [kept] = clearForSignature([{ ...text("own", 86, 2, 12, 7), binding: "logos" }], { ...on, logo: null });
    expect(kept.hidden).toBeUndefined();
  });

  it("a line on one side shrinks from that side alone; nothing moves when the signature is off", () => {
    const [left] = clearForSignature([text("left", 2, 90, 40, 6)], on);
    expect(left.x).toBeCloseTo(19.6);
    expect(left.x + left.width).toBeCloseTo(42);
    const all = [text("line", 10, 92, 80, 5)];
    expect(clearForSignature(all, { ...on, enabled: false })).toBe(all);
  });
});
