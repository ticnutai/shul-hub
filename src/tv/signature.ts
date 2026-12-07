/**
 * The synagogue's signature on every page of the board, whatever the page
 * and whatever its kit (the gabbai of אפי קפיטל, 7.12.2026): "בס״ד" at the
 * top, the logo of קרובים under it on the right, and at the foot a card -
 * "לכל נושא של יהדות", the rabbi, his phone, and a code to scan beside it
 * that opens the phone's dialler on that number. Drawn over the page
 * (TvSignature), so a page, an occasion's kit or a picture page all carry it.
 * Off unless a board turns it on.
 */
export type SignatureCardPlace = 'left' | 'right' | 'center' | 'strip';

/**
 * The strip along the foot of every page, in percents of the board's height:
 * the page above it drawn a little shorter - its frames lifted and made
 * smaller, its letters as they were - so the rabbi's card always has its place
 * and covers nothing (the gabbai, 7.12.2026: "lift it all, the frames a little
 * smaller, so everything fits, in every kit").
 */
export const FOOT_STRIP = 9;

export interface TvSignature {
  enabled: boolean;
  /** "בס״ד" in the top corner. */
  bsd: boolean;
  /** The logo under it; null - none. */
  logo: string | null;
  /** The card at the foot. */
  card: boolean;
  topic: string;
  name: string;
  phone: string;
  /** Where the card stands along the foot. */
  cardPlace: SignatureCardPlace;
}

export const KAROVIM_LOGO = '/karovim-logo-v2.png';
/** The logo of אפי קפיטל, its letters in gold to read on velvet, wood and stone (the gabbai, 7.12.2026: "אפי קפיטל, not קרובים"). */
export const AFI_CAPITAL_LOGO = '/new-shul-assets/afi-capital-logo-gold.png';

/** The logos the corner can carry. */
export const SIGNATURE_LOGOS = [
  { url: AFI_CAPITAL_LOGO, name: 'אפי קפיטל' },
  { url: KAROVIM_LOGO, name: 'קרובים' },
] as const;

export const DEFAULT_SIGNATURE: TvSignature = {
  enabled: false,
  bsd: true,
  logo: AFI_CAPITAL_LOGO,
  card: true,
  topic: 'לכל נושא של יהדות',
  name: 'הרב חיים אושרי',
  phone: '054-647-3461',
  cardPlace: 'left',
};

const text = (v: unknown, fallback: string, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : fallback);
const safeLogo = (v: unknown) =>
  v === null ? null : typeof v === 'string' && (/^\/[\w./-]+$/.test(v) || /^https:\/\/[^\s"'()<>]+$/.test(v)) ? v : DEFAULT_SIGNATURE.logo;

export function normalizeSignature(raw: unknown): TvSignature {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return { ...DEFAULT_SIGNATURE };
  const r = raw as Record<string, unknown>;
  const d = DEFAULT_SIGNATURE;
  return {
    enabled: r.enabled === true,
    bsd: r.bsd !== false,
    logo: 'logo' in r ? safeLogo(r.logo) : d.logo,
    card: r.card !== false,
    topic: text(r.topic, d.topic, 40),
    name: text(r.name, d.name, 40),
    phone: text(r.phone, d.phone, 20).replace(/[^\d+\- ]/g, ''),
    cardPlace: r.cardPlace === 'right' || r.cardPlace === 'center' || r.cardPlace === 'strip' ? r.cardPlace : 'left',
  };
}

/**
 * Where the signature stands, in percents of the board (x, y, width, height),
 * with a little air around it: the corner on the right, the card at the foot.
 * Measured on the board (TvSignature's tv.css, 16:9).
 */
type Zone = readonly [number, number, number, number];
export function signatureZones(s: TvSignature): Zone[] {
  if (!s.enabled) return [];
  const zones: Zone[] = [];
  if (s.bsd || s.logo) zones.push(s.logo ? [87.5, 0, 12.5, 13] : [94, 0, 6, 5.5]);
  if (s.card && (s.name || s.phone) && s.cardPlace !== 'strip') {
    const w = 19;
    const x = s.cardPlace === 'right' ? 100 - w : s.cardPlace === 'center' ? 50 - w / 2 : 0;
    zones.push([x, 85.5, w, 14.5]);
  }
  return zones;
}

/** The parts of a board the signature might stand on: its words and its small pictures (a logo), never the painted background or a container's board and frame. */
interface Placed { kind: string; x: number; y: number; width: number; height: number; hidden?: boolean; name: string; binding?: string }
const meets = (e: Placed, [zx, zy, zw, zh]: Zone) => e.x < zx + zw && e.x + e.width > zx && e.y < zy + zh && e.y + e.height > zy;

/**
 * The page made room for the signature (the gabbai: "fit it in"): a line of
 * words under the card or the corner is made shorter from that side - kept
 * centred when it was centred on the board - and a small picture there (a
 * logo) moves out beside it. Every kit, the ones to come too, without
 * touching what is saved: the board is drawn so, the editor shows so.
 */
export function clearForSignature<T extends Placed>(elements: T[], s: TvSignature): T[] {
  const zones = signatureZones(s);
  if (!zones.length) return elements;
  return elements.map((e) => {
    if (e.hidden) return e;
    let out = e;
    for (const z of zones) {
      if (!meets(out, z)) continue;
      const [zx, , zw] = z;
      const zr = zx + zw;
      // The board's own logos where the signature's logo stands: it takes their place, not one more beside it.
      if (out.binding === 'logos' && s.logo && z[1] === 0) return { ...out, hidden: true };
      if (out.kind === 'text') {
        const centred = Math.abs(out.x + out.width / 2 - 50) < 3;
        const left = out.x + out.width;
        // A card in the middle of the foot is the gabbai's own choice of place: the words there are left as they are.
        if (zx <= 0.5) {
          // The zone on the left of the words: they begin after it.
          const cut = zr + 0.6 - out.x;
          const width = out.width - cut * (centred ? 2 : 1);
          if (width >= 8) out = { ...out, x: out.x + cut, width };
        } else if (zr >= 99.5) {
          // On their right: they end before it.
          const cut = left - (zx - 0.6);
          const width = out.width - cut * (centred ? 2 : 1);
          if (width >= 8) out = { ...out, x: centred ? out.x + cut : out.x, width };
        }
      } else if (out.kind === 'image' && out.width * out.height <= 300) {
        // A logo: moved out beside the zone, on the board's inner side.
        const x = zx > 50 ? zx - 0.6 - out.width : zr + 0.6;
        out = { ...out, x: Math.max(0, Math.min(100 - out.width, x)) };
      }
    }
    return out;
  });
}

/**
 * What the code to scan says: the number to call, in full - an Israeli
 * number with its country (054... is +97254...), so it works from any phone.
 */
export function dialLink(phone: string): string | null {
  const digits = phone.replace(/[^\d+]/g, '');
  if (digits.replace(/\D/g, '').length < 7) return null;
  if (digits.startsWith('+')) return `tel:${digits}`;
  if (digits.startsWith('0')) return `tel:+972${digits.slice(1)}`;
  return `tel:${digits}`;
}
