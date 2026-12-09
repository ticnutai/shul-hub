/**
 * Screens of pictures (the gabbai of אפי קפיטל, 7.12.2026): as many as the
 * synagogue wants, each a page of its own in the board's turns - one picture
 * at a time or a collage of several, each in a frame, filling it or seen
 * whole. Edited in the editor's own tab ("תמונות", PicturesTab).
 *
 * A screen of pictures is the board's, not a page's or an occasion's: it
 * takes its turn on every board alike, a board of parts included - drawn
 * over the whole board (GalleryStage), the signature over it.
 */
import { isSafeUrl } from './themes';

export const GALLERY_LAYOUTS = ['one', 'two', 'three', 'four', 'six', 'mosaic', 'scatter'] as const;
export type GalleryLayout = (typeof GALLERY_LAYOUTS)[number];
/** How many pictures each collage shows at once. */
export const LAYOUT_COUNT: Record<GalleryLayout, number> = { one: 1, two: 2, three: 3, four: 4, six: 6, mosaic: 5, scatter: 5 };
export const LAYOUT_NAMES: Record<GalleryLayout, string> = {
  one: 'תמונה אחת',
  two: 'שתיים זו לצד זו',
  three: 'אחת גדולה ושתיים',
  four: 'ארבע (2 × 2)',
  six: 'שש (3 × 2)',
  mosaic: 'פסיפס: גדולה וארבע קטנות',
  scatter: "קולאז' מפוזר",
};

export const PICTURE_FRAMES = ['none', 'thin', 'gold', 'wood', 'polaroid', 'rounded', 'oval', 'arch', 'shadow'] as const;
export type PictureFrame = (typeof PICTURE_FRAMES)[number];
export const FRAME_NAMES: Record<PictureFrame, string> = {
  none: 'בלי מסגרת',
  thin: 'קו לבן דק',
  gold: 'מסגרת זהב',
  wood: 'מסגרת עץ',
  polaroid: 'תמונה מודפסת (שוליים לבנים)',
  rounded: 'פינות מעוגלות',
  oval: 'אליפסה',
  arch: 'קשת',
  shadow: 'צל בלבד',
};

/** "cover": the picture fills its frame, its edges cut; "contain": all of it seen, the rest of the frame its own picture blurred. */
export const PICTURE_FITS = ['cover', 'contain'] as const;
export type PictureFit = (typeof PICTURE_FITS)[number];
export const FIT_NAMES: Record<PictureFit, string> = { cover: 'ממלאת את המסגרת (הקצוות נחתכים)', contain: 'רואים את כולה' };

/** Which part of a picture stays in sight when it fills a frame of another shape. */
export const PICTURE_FOCI = ['top', 'center', 'bottom'] as const;
export type PictureFocus = (typeof PICTURE_FOCI)[number];
export const FOCUS_NAMES: Record<PictureFocus, string> = { top: 'למעלה', center: 'באמצע', bottom: 'למטה' };

export const GALLERY_GROUNDS = ['blur', 'dark', 'light', 'velvet'] as const;
export type GalleryGround = (typeof GALLERY_GROUNDS)[number];
export const GROUND_NAMES: Record<GalleryGround, string> = { blur: 'התמונה עצמה, מטושטשת', dark: 'כהה', light: 'בהיר', velvet: 'קטיפה בורדו' };

export interface GalleryPicture {
  url: string;
  caption?: string;
  /** This picture's own fit, when not the screen's. */
  fit?: PictureFit;
  focus?: PictureFocus;
}

export interface Gallery {
  id: string;
  name: string;
  /** Off: kept, but not in the board's turns. */
  enabled: boolean;
  pictures: GalleryPicture[];
  /** How long each picture - or each collage of them - is on, in seconds. */
  seconds: number;
  layout: GalleryLayout;
  frame: PictureFrame;
  fit: PictureFit;
  ground: GalleryGround;
  /** A heading over the pictures ("תמונות מהחנוכה"); empty - none. */
  title: string;
  /** The pictures' captions under them. */
  captions: boolean;
  /** "weekdays": not on Shabbat or a festival - by the calendar, whether or not its card is on the board (useBoardData). */
  days: 'all' | 'weekdays';
  /** A slow zoom on each picture while it is on. */
  motion: boolean;
}

export const MAX_GALLERIES = 20;
export const MAX_GALLERY_PICTURES = 150;
export const newGalleryId = () => `g_${Math.random().toString(36).slice(2, 10)}`;

export function newGallery(name: string): Gallery {
  return { id: newGalleryId(), name, enabled: true, pictures: [], seconds: 8, layout: 'one', frame: 'gold', fit: 'contain', ground: 'blur', title: '', captions: true, days: 'weekdays', motion: true };
}

const oneOf = <T extends string>(v: unknown, all: readonly T[], d: T): T => (all.includes(v as T) ? (v as T) : d);
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.slice(0, max) : '');

function normalizePicture(raw: unknown): GalleryPicture | null {
  const r = (typeof raw === 'string' ? { url: raw } : raw) as Record<string, unknown> | null;
  if (!r || typeof r !== 'object' || typeof r.url !== 'string' || !isSafeUrl(r.url) || !/^(https:\/\/|\/new-shul-assets\/)/.test(r.url)) return null;
  return {
    url: r.url as string,
    ...(typeof r.caption === 'string' && r.caption.trim() ? { caption: r.caption.slice(0, 120) } : {}),
    ...(PICTURE_FITS.includes(r.fit as PictureFit) ? { fit: r.fit as PictureFit } : {}),
    ...(PICTURE_FOCI.includes(r.focus as PictureFocus) && r.focus !== 'center' ? { focus: r.focus as PictureFocus } : {}),
  };
}

export function normalizeGalleries(raw: unknown): Gallery[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: Gallery[] = [];
  for (const g of raw.slice(0, MAX_GALLERIES)) {
    if (!g || typeof g !== 'object') continue;
    const r = g as Record<string, unknown>;
    const id = typeof r.id === 'string' && /^g_[a-z0-9]{4,16}$/.test(r.id) && !seen.has(r.id) ? r.id : newGalleryId();
    seen.add(id);
    const d = newGallery('');
    out.push({
      id,
      name: text(r.name, 60) || 'מסך תמונות',
      enabled: r.enabled !== false,
      pictures: (Array.isArray(r.pictures) ? r.pictures : []).map(normalizePicture).filter((p): p is GalleryPicture => p !== null).slice(0, MAX_GALLERY_PICTURES),
      seconds: typeof r.seconds === 'number' && Number.isFinite(r.seconds) ? Math.round(Math.min(120, Math.max(3, r.seconds))) : d.seconds,
      layout: oneOf(r.layout, GALLERY_LAYOUTS, d.layout),
      frame: oneOf(r.frame, PICTURE_FRAMES, d.frame),
      fit: oneOf(r.fit, PICTURE_FITS, d.fit),
      ground: oneOf(r.ground, GALLERY_GROUNDS, d.ground),
      title: text(r.title, 80),
      captions: r.captions !== false,
      days: r.days === 'all' ? 'all' : 'weekdays',
      motion: r.motion !== false,
    });
  }
  return out;
}

/**
 * The collage a screen is drawn in: its own, unless it has fewer pictures than
 * the collage has places - then the one made for as many as it has, never a
 * place left empty (a "six" of five pictures).
 */
export function galleryLayout(g: Pick<Gallery, 'pictures' | 'layout'>): GalleryLayout {
  const n = g.pictures.length;
  if (n >= LAYOUT_COUNT[g.layout]) return g.layout;
  if (g.layout === 'scatter' && n >= 3) return 'scatter';
  return n >= 5 ? 'mosaic' : n === 4 ? 'four' : n === 3 ? 'three' : n === 2 ? 'two' : 'one';
}

/** The pictures in the turns they show in: one collage after another, the last filled from the first. */
export function galleryGroups(g: Pick<Gallery, 'pictures' | 'layout'>): GalleryPicture[][] {
  const n = LAYOUT_COUNT[galleryLayout(g)];
  const pics = g.pictures;
  if (!pics.length) return [];
  if (pics.length <= n) return [pics];
  const groups: GalleryPicture[][] = [];
  for (let i = 0; i < pics.length; i += n) {
    const group = pics.slice(i, i + n);
    // A collage is never half empty: the last one borrows from the first pictures.
    for (let j = 0; group.length < n; j++) group.push(pics[j % pics.length]);
    groups.push(group);
  }
  return groups;
}

/** How long the screen holds the board: every collage once. */
export const galleryHoldSeconds = (g: Gallery) => Math.max(1, galleryGroups(g).length) * g.seconds;
