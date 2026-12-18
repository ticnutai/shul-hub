import { isPartShape, type PartShape } from './partShapes';
import { normalizeNextMark, type NextMark } from './nextMark';
import type { CSSProperties } from 'react';
import type { ElementDefaults } from './config';
import { contrast, MIN_CONTRAST, parseColour, type Rgba } from './readability';
import { ZMAN_DISPLAY_KEYS } from '@/community/lib/zmanim';
/** Free elements share the board's config, undo history and renderer. Coordinates are percentages. */
export const ELEMENT_KINDS = ['column', 'ornament', 'frame', 'box', 'text', 'image'] as const;
export type ElementKind = typeof ELEMENT_KINDS[number];
export const ELEMENT_BINDINGS = ['clock', 'analog', 'prayers', 'lessons', 'title', 'date', 'occasion', 'zmanim', 'footer', 'logos', 'announcements', 'parasha', 'dafYomi', 'amudYomi', 'seasonal', 'shabbat', 'shabbatTitle', 'occasionPictures', 'chanukiah', 'rabbiCard', 'shabbatIn', 'shabbatOut', 'chanukahNight', 'fast', 'shabbatTimes', 'shabbatDay', 'occasionText'] as const;
export type ElementBinding = typeof ELEMENT_BINDINGS[number];
export const ELEMENT_NAMES: Record<ElementKind, string> = { column: 'עמוד קלאסי', ornament: 'עיטור', frame: 'מסגרת', box: 'תיבה', text: 'טקסט', image: 'תמונה' };
export interface BoardElement {
  id: string; kind: ElementKind; name: string; x: number; y: number; width: number; height: number;
  color: string; fill: string; text: string; image: string; fontSize: number; opacity: number;
  rotation: number; locked: boolean; hidden: boolean; group: string | null;
  crop?: { x: number; y: number; width: number; height: number };
  /** Non-destructive source-pixel mask. Holes expose independent layers below. */
  sourceMask?: { width: number; height: number; path: string; holes: string[] };
  /** Non-destructive colour adjustment for image artwork, including image frames. */
  imageTune?: { hue: number; saturation: number; brightness: number };
  /** A frame's thickness against its natural one (1): .25 thin to 4 heavy. */
  frameWidth?: number;
  /** A colour-editable arched fill beneath an independent arched picture frame. */
  archFill?: boolean;
  /**
   * A box dressed from the backgrounds' gallery - a colour, a gradient or a
   * picture with its overlay - as the board's own background is: one board
   * of the board, or all of them, in a look of their own.
   */
  paint?: PartPaint;
  /** A drawn box or frame - or a picture of one's own - cut to one of the board's shapes (partShapes.ts). */
  shape?: PartShape;
  /** A picture of one's own: all of it seen ('contain', absent) or filling its shape, its edges cut ('cover'). */
  fit?: 'contain' | 'cover';
  /** A picture of one's own keeps its proportions when its handles are dragged. */
  ratio?: boolean;
  binding?: ElementBinding;
  rowsPerPage?: number;
  /** The prayers, a line for each prayer with all its times beside it ("שחרית 06:15 07:15"), all of them together - not a row for each minyan, in pages. */
  byPrayer?: boolean;
  /** A list that does not fit, in pages: how long each page shows, in seconds (absent: 15). */
  pageSeconds?: number;
  /** The next minyan, lesson or time of the day marked on this list: its shape and colour (nextMark.ts). Absent: a highlighted row. */
  nextMark?: NextMark;
  zmanKeys?: (typeof ZMAN_DISPLAY_KEYS)[number][];
  /**
   * Content longer than its frame, moved rather than shrunk or paged: the
   * board's own scrolling (AutoScroll) - stopping at the ends, or the endless
   * curtain. Absent: a notice is shrunk to fit, a list turns its pages.
   */
  scroll?: ElementScroll;
  /**
   * A plain panel behind the content, in the colour of the frame's own
   * parchment: an arch drawn for three lines of prayers has lines across it,
   * and a notice or the day's times written over them is hard to read.
   */
  backdrop?: boolean;
  /** Other content this frame takes turns with, each for `alternateSeconds`. */
  alternates?: ElementBinding[];
  alternateSeconds?: number;
  /**
   * What has nothing to show now, in a frame with other contents: passed over
   * ('skip'), or the others only in its place - the first that has something
   * ('instead'). Absent: each in its turn, empty or not.
   */
  empties?: 'skip' | 'instead';
  /** A heading's words in the same turns: one for each content of its frame. With its own `empties`, its `alternates` are the frame's contents, and it passes over an empty one as they do (turnsNow). */
  alternateTexts?: string[];
  /** A symbol laid over the top of an arch (artSymbols.ts): which one. */
  symbol?: string;
  /** The text's own font, of those the board loads; absent - the board's font. */
  font?: ElementFont;
  /** Absent: bold, as every part was drawn until now. "black": the font's heaviest, for letters over a painted picture (the Chanukah rooms). */
  weight?: 'normal' | 'bold' | 'black';
  italic?: boolean;
  /** Absent: centred. */
  align?: 'right' | 'center' | 'left';
  /** A soft shadow under the letters, for text over a busy picture. */
  shadow?: boolean;
  /**
   * Long text breaks into lines and keeps its size (true), or stays on one
   * line and is made smaller to fit (false). Absent: what the part did until
   * now (wraps(), below) - a text of the gabbai's wraps, a name or a date fits.
   */
  wrap?: boolean;
}

/** The fonts a part may wear: the families the board loads (themes.ts TV_FONTS_HREF). */
export const ELEMENT_FONTS = {
  frank: { name: 'פרנק רוהל', family: '"Frank Ruhl Libre"' },
  david: { name: 'דוד', family: '"David Libre"' },
  heebo: { name: 'חיבו', family: '"Heebo"' },
  assistant: { name: 'אסיסטנט', family: '"Assistant"' },
  rubik: { name: 'רוביק', family: '"Rubik"' },
  secular: { name: 'סקולר', family: '"Secular One"' },
} as const;
export type ElementFont = keyof typeof ELEMENT_FONTS;

/** Whether a part's long text breaks into lines (true) or is made smaller on one line. */
export const wraps = (e: BoardElement) => e.wrap ?? (e.kind === 'text' && !e.binding);

/** The letters of a part: its font, weight, slant, alignment and shadow. */
export function textLook(e: BoardElement): CSSProperties {
  return {
    fontWeight: e.weight === 'normal' ? 400 : e.weight === 'black' ? 900 : 700,
    textAlign: e.align ?? 'center',
    ...(e.font ? { fontFamily: `${ELEMENT_FONTS[e.font].family}, "Segoe UI", system-ui, sans-serif` } : {}),
    ...(e.italic ? { fontStyle: 'italic' } : {}),
    ...(e.shadow ? { textShadow: '0 0.15cqh 0.5cqh rgba(0, 0, 0, 0.55)' } : {}),
  };
}
export type ElementScroll = 'pause' | 'loop';
/** The content that can move in its frame: lists and paragraphs. */
export const SCROLLABLE: ElementBinding[] = ['prayers', 'lessons', 'zmanim', 'announcements', 'footer'];
export const MAX_ELEMENTS = 80;
export const elementId = () => `el_${crypto.randomUUID()}`;
export function newElement(kind: ElementKind): BoardElement {
  return { id: elementId(), kind, name: ELEMENT_NAMES[kind], x: 10, y: 15,
    width: kind === 'column' ? 8 : 30, height: kind === 'column' ? 75 : kind === 'text' || kind === 'ornament' ? 12 : 35,
    color: '#c9a45d', fill: kind === 'box' ? '#fff8e8' : 'transparent', text: kind === 'text' ? 'טקסט חדש' : '', image: '',
    fontSize: 4, opacity: 1, rotation: 0, locked: false, hidden: false, group: null };
}
/**
 * A picture a board element may show: one of the artwork that ships with the
 * site (/new-shul-assets/...), or one uploaded to the synagogue's own picture
 * storage - on the database's own address, or on the address of the cloud it\n * moved to (lovable.cloud): there every picture uploaded into a part was wiped\n * as the board was read, and a part with a picture of one's own stood empty.\n * Never a picture written into the settings themselves (a data URL):
 * the settings travel to every screen on every change, and a picture there
 * would make each of them megabytes. Imports upload their pictures first.
 */
export const STORAGE_IMAGE = /^https:\/\/(?:[a-z0-9]{20}\.supabase\.co|[a-z0-9-]{1,80}\.lovable\.cloud)\/storage\/v1\/object\/public\/community-media\/[\w./-]{1,300}$/;
export const safeImage = (s: unknown): boolean =>
  typeof s === 'string' && s.length < 2000 && (/^\/new-shul-assets\/[a-zA-Z0-9._-]+$/.test(s) || STORAGE_IMAGE.test(s));
/** A box's look from the backgrounds' gallery: the same four things a background is. */
export interface PartPaint { fill: string | null; picture: string | null; overlay: string | null; strength: number }
const safeGradient = (s: unknown): s is string =>
  typeof s === 'string' && s.length <= 400 && (/^#[\da-f]{3,8}$/i.test(s) || (/^(?:linear|radial|conic)-gradient\(/i.test(s) && !/url|[;"'{}<>\\]/i.test(s)));
const safePicture = (s: unknown): s is string =>
  typeof s === 'string' && s.length < 2000 && !/["'()\s<>]/.test(s) && (safeImage(s) || /^backdrop:[a-z0-9-]{1,40}$/.test(s) || s.startsWith('https://'));
export function normalizePaint(v: unknown): PartPaint | undefined {
  if (!v || typeof v !== 'object') return undefined;
  const r = v as Record<string, unknown>;
  const fill = safeGradient(r.fill) ? r.fill : null, picture = safePicture(r.picture) ? r.picture : null;
  if (!fill && !picture) return undefined;
  return { fill, picture, overlay: picture && safeGradient(r.overlay) ? r.overlay : null, strength: typeof r.strength === 'number' && Number.isFinite(r.strength) ? Math.min(.95, Math.max(0, r.strength)) : .55 };
}
const colour = (s: unknown, fallback: string) => typeof s === 'string' && /^(#[\da-f]{3,8}|transparent)$/i.test(s) ? s : fallback;
const n = (v: unknown, fallback: number, min: number, max: number) => typeof v === 'number' && Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
const safePath = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 20000 && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s+-]+$/.test(v);
function normalizeMask(v: unknown): BoardElement['sourceMask'] {
  if(!v || typeof v!=='object')return;
  const m=v as Record<string,unknown>;
  if(!safePath(m.path)||!Array.isArray(m.holes)||m.holes.length>50||!m.holes.every(safePath))return;
  if(typeof m.width!=='number'||typeof m.height!=='number'||!Number.isFinite(m.width)||!Number.isFinite(m.height)||m.width<1||m.height<1||m.width>8192||m.height>8192)return;
  return {width:m.width,height:m.height,path:m.path,holes:[...m.holes]};
}
export function normalizeElements(raw: unknown): BoardElement[] {
  const seen = new Set<string>();
  if (!Array.isArray(raw)) return [];
  return raw.slice(0, MAX_ELEMENTS).flatMap((v) => {
    if (!v || typeof v !== 'object' || !ELEMENT_KINDS.includes(v.kind) || typeof v.id !== 'string' || !/^[\w-]{1,80}$/.test(v.id) || seen.has(v.id)) return [];
    seen.add(v.id);
    const d = newElement(v.kind);
    const width = n(v.width, d.width, 1, 100), height = n(v.height, d.height, 1, 100);
    const cropWidth = n(v.crop?.width, 100, 1, 100), cropHeight = n(v.crop?.height, 100, 1, 100);
    return [{ ...d, id: v.id, width, height, x: n(v.x, 0, 0, 100 - width), y: n(v.y, 0, 0, 100 - height),
      ...(v.crop && typeof v.crop === 'object' ? { crop: { x: n(v.crop.x, 0, 0, 100 - cropWidth), y: n(v.crop.y, 0, 0, 100 - cropHeight), width: cropWidth, height: cropHeight } } : {}),
      ...(normalizeMask(v.sourceMask) ? {sourceMask:normalizeMask(v.sourceMask)} : {}),
      ...(v.kind==='box' && v.archFill===true ? {archFill:true} : {}),
      ...(v.kind==='box' && normalizePaint(v.paint) ? {paint:normalizePaint(v.paint)} : {}),
      ...((['box','frame'].includes(v.kind)||(v.kind==='image'&&!v.crop&&!v.sourceMask))&&isPartShape(v.shape)?{shape:v.shape}:{}),
      ...(v.kind==='image'&&v.fit==='cover'?{fit:'cover' as const}:{}),
      ...(v.kind==='image'&&v.ratio===true?{ratio:true}:{}),
      ...((v.kind === 'image' || v.kind === 'frame') && v.imageTune && typeof v.imageTune === 'object' ? {imageTune:{hue:n(v.imageTune.hue,0,-180,180),saturation:n(v.imageTune.saturation,1,0,2),brightness:n(v.imageTune.brightness,1,.2,2)}} : {}),
      ...(v.kind==='frame'&&typeof v.frameWidth==='number'&&v.frameWidth!==1?{frameWidth:n(v.frameWidth,1,FRAME_WIDTH_MIN,FRAME_WIDTH_MAX)}:{}),
      ...(ELEMENT_BINDINGS.includes(v.binding) ? { binding: v.binding } : {}),
      ...(typeof v.rowsPerPage === 'number' ? { rowsPerPage: Math.round(n(v.rowsPerPage, 3, 1, 30)) } : {}),
      ...(v.byPrayer === true ? { byPrayer: true } : {}),
      ...(typeof v.pageSeconds === 'number' ? { pageSeconds: Math.round(n(v.pageSeconds, 15, 3, 600)) } : {}),
      ...(normalizeNextMark(v.nextMark) ? { nextMark: normalizeNextMark(v.nextMark) } : {}),
      ...(v.scroll === 'pause' || v.scroll === 'loop' ? { scroll: v.scroll as ElementScroll } : {}),
      ...(v.backdrop === true ? { backdrop: true } : {}),
      ...(Array.isArray(v.alternates) && v.alternates.some((b: unknown) => ELEMENT_BINDINGS.includes(b as ElementBinding))
        ? { alternates: [...new Set(v.alternates.filter((b: unknown) => ELEMENT_BINDINGS.includes(b as ElementBinding)))].slice(0, 5) as ElementBinding[], alternateSeconds: Math.round(n(v.alternateSeconds, 20, 5, 300)) } : {}),
      ...(Array.isArray(v.alternateTexts) && v.alternateTexts.every((t: unknown) => typeof t === 'string') && v.alternateTexts.length > 1
        ? { alternateTexts: v.alternateTexts.slice(0, 6).map((t: string) => t.slice(0, 80)), alternateSeconds: Math.round(n(v.alternateSeconds, 20, 5, 300)) } : {}),
      ...(v.empties === 'skip' || v.empties === 'instead' ? { empties: v.empties as 'skip' | 'instead' } : {}),
      ...(typeof v.symbol === 'string' && /^[a-z]{1,20}$/.test(v.symbol) ? { symbol: v.symbol } : {}),
      ...(typeof v.font === 'string' && v.font in ELEMENT_FONTS ? { font: v.font as ElementFont } : {}),
      ...(v.weight === 'normal' || v.weight === 'bold' || v.weight === 'black' ? { weight: v.weight as 'normal' | 'bold' | 'black' } : {}),
      ...(v.italic === true ? { italic: true } : {}),
      ...(v.align === 'right' || v.align === 'center' || v.align === 'left' ? { align: v.align as 'right' | 'center' | 'left' } : {}),
      ...(v.shadow === true ? { shadow: true } : {}),
      ...(typeof v.wrap === 'boolean' ? { wrap: v.wrap } : {}),
      ...(Array.isArray(v.zmanKeys) ? {zmanKeys:[...new Set(v.zmanKeys.filter((k:unknown)=>ZMAN_DISPLAY_KEYS.includes(k as typeof ZMAN_DISPLAY_KEYS[number])))] as BoardElement['zmanKeys']} : {}),
      name: typeof v.name === 'string' ? v.name.slice(0, 80) : d.name, text: typeof v.text === 'string' ? v.text.slice(0, 2000) : '',
      color: colour(v.color, d.color), fill: colour(v.fill, d.fill), image: safeImage(v.image) || (v.kind === 'frame' && typeof v.image === 'string' && /^frame:[a-z0-9-]{1,40}$/.test(v.image)) ? v.image : '',
      fontSize: n(v.fontSize, 4, .5, 20), opacity: n(v.opacity, 1, 0, 1), rotation: n(v.rotation, 0, -180, 180),
      locked: v.locked === true, hidden: v.hidden === true, group: typeof v.group === 'string' && /^[\w-]{1,80}$/.test(v.group) ? v.group : null }];
  });
}
export function moveElements(all: BoardElement[], ids: string[], dx: number, dy: number) {
  const chosen = all.filter(e => ids.includes(e.id));
  if (!chosen.length || chosen.some(e => e.locked)) return all;
  dx = Math.max(-Math.min(...chosen.map(e => e.x)), Math.min(dx, 100 - Math.max(...chosen.map(e => e.x + e.width))));
  dy = Math.max(-Math.min(...chosen.map(e => e.y)), Math.min(dy, 100 - Math.max(...chosen.map(e => e.y + e.height))));
  return all.map(e => ids.includes(e.id) ? { ...e, x: e.x + dx, y: e.y + dy } : e);
}

export type ElementAlignment = 'left' | 'right' | 'top' | 'bottom' | 'center-x' | 'center-y';
/** Align the selection as one unit, preserving the spacing inside groups. */
export function alignElements(all: BoardElement[], ids: string[], alignment: ElementAlignment) {
  const selected = all.filter(e => ids.includes(e.id));
  if (!selected.length || selected.some(e => e.locked)) return all;
  const left = Math.min(...selected.map(e => e.x)), right = Math.max(...selected.map(e => e.x + e.width));
  const top = Math.min(...selected.map(e => e.y)), bottom = Math.max(...selected.map(e => e.y + e.height));
  const dx = alignment === 'left' ? -left : alignment === 'right' ? 100 - right : alignment === 'center-x' ? 50 - (left + right) / 2 : 0;
  const dy = alignment === 'top' ? -top : alignment === 'bottom' ? 100 - bottom : alignment === 'center-y' ? 50 - (top + bottom) / 2 : 0;
  return moveElements(all, ids, dx, dy);
}

/**
 * The units of a selection: each container (its `group`) moves as one, every
 * other part by itself - so lining up three containers lines up their frames,
 * not each heading on its own.
 */
function selectionUnits(all: BoardElement[], ids: string[]) {
  const units = new Map<string, BoardElement[]>();
  for (const e of all) if (ids.includes(e.id)) { const k = e.group ?? `part:${e.id}`; units.set(k, [...(units.get(k) ?? []), e]); }
  return [...units.values()].map(parts => ({
    ids: parts.map(e => e.id),
    x: Math.min(...parts.map(e => e.x)), y: Math.min(...parts.map(e => e.y)),
    right: Math.max(...parts.map(e => e.x + e.width)), bottom: Math.max(...parts.map(e => e.y + e.height)),
  }));
}
const shift = (all: BoardElement[], moves: Map<string, [number, number]>) =>
  all.map(e => { const m = moves.get(e.id); return m ? { ...e, x: Math.round((e.x + m[0]) * 100) / 100, y: Math.round((e.y + m[1]) * 100) / 100 } : e; });

/** Lines the chosen parts up with one another - by the edge or middle of all of them together. */
export function alignTogether(all: BoardElement[], ids: string[], alignment: ElementAlignment) {
  const units = selectionUnits(all, ids);
  if (units.length < 2 || all.some(e => ids.includes(e.id) && e.locked)) return all;
  const left = Math.min(...units.map(u => u.x)), right = Math.max(...units.map(u => u.right));
  const top = Math.min(...units.map(u => u.y)), bottom = Math.max(...units.map(u => u.bottom));
  const moves = new Map<string, [number, number]>();
  for (const u of units) {
    const dx = alignment === 'left' ? left - u.x : alignment === 'right' ? right - u.right : alignment === 'center-x' ? (left + right) / 2 - (u.x + u.right) / 2 : 0;
    const dy = alignment === 'top' ? top - u.y : alignment === 'bottom' ? bottom - u.bottom : alignment === 'center-y' ? (top + bottom) / 2 - (u.y + u.bottom) / 2 : 0;
    for (const id of u.ids) moves.set(id, [dx, dy]);
  }
  return shift(all, moves);
}

/** Even spaces between the chosen parts, the first and last staying where they are. */
export function distributeElements(all: BoardElement[], ids: string[], axis: 'x' | 'y') {
  const units = selectionUnits(all, ids);
  if (units.length < 3 || all.some(e => ids.includes(e.id) && e.locked)) return all;
  const start = (u: typeof units[number]) => axis === 'x' ? u.x : u.y;
  const end = (u: typeof units[number]) => axis === 'x' ? u.right : u.bottom;
  units.sort((a, b) => start(a) - start(b));
  const span = end(units.at(-1)!) - start(units[0]);
  const gap = (span - units.reduce((n, u) => n + end(u) - start(u), 0)) / (units.length - 1);
  const moves = new Map<string, [number, number]>();
  let at = start(units[0]);
  for (const u of units) {
    const d = at - start(u);
    for (const id of u.ids) moves.set(id, axis === 'x' ? [d, 0] : [0, d]);
    at += end(u) - start(u) + gap;
  }
  return shift(all, moves);
}

/** What each live binding shows, in the gabbai's words. One list for the picker and for adding. */
export const BINDING_LABELS: Record<ElementBinding, string> = {
  zmanim: 'זמני היום', announcements: 'הודעות', prayers: 'תפילות היום', lessons: 'שיעורי היום',
  seasonal: 'תוספות בתפילה', dafYomi: 'דף יומי', amudYomi: 'עמוד יומי', footer: 'פרשה ולימוד יומי',
  logos: 'לוגואים', parasha: 'פרשת השבוע', date: 'תאריך עברי', occasion: 'המועד היום', title: 'שם בית הכנסת',
  shabbat: 'זמני השבת וההפטרה', shabbatTitle: 'שבת קודש ופרשת השבוע',
  clock: 'שעון דיגיטלי', analog: 'שעון מחוגים',
  occasionPictures: 'תמונות המועד', chanukiah: 'נרות החנוכייה לפי היום',
  rabbiCard: 'כרטיס הרב עם קוד לסריקה',
  shabbatIn: 'כניסת השבת', shabbatOut: 'צאת השבת', chanukahNight: 'נר החנוכה של הערב',
  fast: 'תחילת הצום וסיומו',
  shabbatTimes: 'כניסת השבת ויציאתה', shabbatDay: 'קריאת שמע, פרשה והפטרה', occasionText: 'מילות המועד',
};

/**
 * A section of the board: a frame and everything standing inside it - the
 * frame of the prayers, its heading and the times themselves. A gabbai who
 * says "the prayers on the right" means all of them, never the text alone
 * floating off its frame. Sections are found by containment, so they work for
 * the art kits (cropped pieces), for drawn frames, and for boxes added here.
 */
export type ElementSide = 'right' | 'center' | 'left';
const CONTAINER_KINDS: ElementKind[] = ['image', 'frame', 'box', 'column'];
/** Half the board, in square percents: anything larger is a backdrop, not a section. */
const MAX_SECTION_AREA = 5000;
type Rect = { x: number; y: number; width: number; height: number };
const areaOf = (r: Rect) => r.width * r.height;
const inside = (a: Rect, b: Rect, t = .5) => a.x >= b.x - t && a.y >= b.y - t && a.x + a.width <= b.x + b.width + t && a.y + a.height <= b.y + b.height + t;
const holds = (c: BoardElement) => CONTAINER_KINDS.includes(c.kind) && areaOf(c) < MAX_SECTION_AREA;

export function sectionOf(all: BoardElement[], id: string): string[] {
  const at = all.findIndex(x => x.id === id), e = all[at];
  if (!e) return [];
  // Parts grouped by hand are a section as they are: the group says what belongs together.
  if (e.group) return all.filter(x => x.group === e.group).map(x => x.id);
  // What stands in a frame is drawn above it: a part laid later over others is not their content.
  const root = all.slice(0, at).filter(c => holds(c) && areaOf(c) >= areaOf(e) && inside(e, c))
    .reduce((best, c) => areaOf(c) > areaOf(best) ? c : best, e);
  const from = all.indexOf(root);
  const ids = new Set(holds(root) ? all.filter((x, i) => i >= from && inside(x, root)).map(x => x.id) : [root.id]);
  ids.add(e.id);
  const groups = new Set(all.filter(x => ids.has(x.id) && x.group).map(x => x.group));
  for (const x of all) if (x.group && groups.has(x.group)) ids.add(x.id);
  return all.filter(x => ids.has(x.id)).map(x => x.id);
}
export function boundsOf(all: BoardElement[], ids: string[]): Rect {
  const chosen = all.filter(e => ids.includes(e.id));
  const x = Math.min(...chosen.map(e => e.x)), y = Math.min(...chosen.map(e => e.y));
  return { x, y, width: Math.max(...chosen.map(e => e.x + e.width)) - x, height: Math.max(...chosen.map(e => e.y + e.height)) - y };
}
export const sideOf = (r: Rect): ElementSide => { const c = r.x + r.width / 2; return c < 40 ? 'left' : c > 60 ? 'right' : 'center'; };
const overlap = (a: Rect, b: Rect) => {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x), h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h / (areaOf(a) + areaOf(b) - w * h) : 0;
};
export type PlaceResult = { elements: BoardElement[]; result: 'moved' | 'swapped' | 'covers' | 'already' | 'locked' | 'missing'; ids: string[]; other?: string;
  /** The section it now stands over ('covers'): what "replace" hides. */
  otherIds?: string[] };
/**
 * A section moved to a side of the board. Where another section already
 * stands there - the lessons, when the prayers go right - the two change
 * places, so the board stays whole instead of one frame over the other.
 * Where the place it leaves is not free (a box added over the middle), it
 * goes alone, and the result says what it now stands over.
 */
export function placeSection(all: BoardElement[], id: string, side: ElementSide): PlaceResult {
  const ids = sectionOf(all, id);
  if (!ids.length) return { elements: all, result: 'missing', ids };
  if (all.some(e => ids.includes(e.id) && e.locked)) return { elements: all, result: 'locked', ids };
  const box = boundsOf(all, ids), from = sideOf(box);
  if (from === side) return { elements: all, result: 'already', ids };
  const x = side === 'center' ? 50 - box.width / 2 : from !== 'center' ? 100 - box.x - box.width : side === 'right' ? 98 - box.width : 2;
  const target = { ...box, x };
  // The sections standing elsewhere, each once, and the one that stands where this one goes.
  const seen = new Set<string>();
  const others: { ids: string[]; box: Rect }[] = [];
  // A frame hidden there leaves its place: a section sent there takes it exactly.
  const empty: { ids: string[]; box: Rect }[] = [];
  for (const e of all) {
    if (ids.includes(e.id) || seen.has(e.id)) continue;
    const other = sectionOf(all, e.id);
    if (other.some(o => ids.includes(o))) continue;
    const off = all.every(x => !other.includes(x.id) || x.hidden);
    if (e.hidden && !off) continue;
    other.forEach(o => seen.add(o));
    const b = boundsOf(all, other);
    if (areaOf(b) < MAX_SECTION_AREA) (off ? empty : others).push({ ids: other, box: b });
  }
  const best = others.map(o => ({ ...o, score: overlap(target, o.box) })).filter(o => o.score >= .3).sort((a, b) => b.score - a.score)[0];
  if (!best) {
    const slot = empty.map(o => ({ ...o, score: overlap(target, o.box) })).filter(o => o.score >= .3).sort((a, b) => b.score - a.score)[0];
    const to = slot ? slot.box.x + slot.box.width / 2 - box.width / 2 : x;
    return { elements: moveElements(all, ids, to - box.x, 0), result: 'moved', ids };
  }
  // Named as the gabbai sees it: by its heading ("זמני תפילות"), not by the name of its picture.
  const mine = all.filter(e => best.ids.includes(e.id));
  const name = mine.find(e => e.kind === 'text' && !e.binding && e.text.trim())?.text
    ?? (mine.find(e => e.binding)?.binding ? BINDING_LABELS[mine.find(e => e.binding)!.binding!] : mine[0]?.name);
  const dx = (best.box.x + best.box.width / 2) - (box.x + box.width / 2);
  // The two change places only where the place left behind is free: the
  // lessons go where the prayers were, never over the clock in the middle.
  const left = { ...best.box, x: best.box.x - dx };
  const blocked = others.some(o => o !== best && (() => {
    const w = Math.min(left.x + left.width, o.box.x + o.box.width) - Math.max(left.x, o.box.x), h = Math.min(left.y + left.height, o.box.y + o.box.height) - Math.max(left.y, o.box.y);
    return w > 0 && h > 0 && w * h > .2 * Math.min(areaOf(left), areaOf(o.box));
  })());
  if (blocked) return { elements: moveElements(all, ids, x - box.x, 0), result: 'covers', ids, other: name, otherIds: best.ids };
  if (all.some(e => best.ids.includes(e.id) && e.locked)) return { elements: all, result: 'locked', ids, other: name };
  return { elements: moveElements(moveElements(all, ids, dx, 0), best.ids, -dx, 0), result: 'swapped', ids, other: name };
}

/**
 * Live content in a frame of its own: the day's times, the announcements,
 * the logos - anything the board knows. Lists get a heading above them; a
 * single line (a clock, a date) fills its frame. One group, so the box moves
 * as one, and alone - never with a frame it was dropped onto.
 */
export function liveBox(binding: ElementBinding): BoardElement[] {
  const label = BINDING_LABELS[binding];
  const tall = ({ zmanim: 66, prayers: 50, lessons: 50, announcements: 34, analog: 24, seasonal: 20, logos: 18, fast: 26, shabbatTimes: 26, shabbatDay: 36, occasionText: 22 } as Partial<Record<ElementBinding, number>>)[binding] ?? 14;
  const headed = ['zmanim', 'prayers', 'lessons', 'announcements', 'seasonal', 'fast', 'shabbatTimes', 'shabbatDay'].includes(binding);
  const base = { x: 34, y: Math.max(2, 50 - tall / 2), width: 32, height: tall };
  const group = elementId();
  const fill = { ...newElement('box'), ...base, name: `מילוי ${label}`, fill: '#122333', color: 'transparent', group };
  const frame = { ...newElement('frame'), ...base, name: `מסגרת ${label}`, color: '#d5b675', group };
  const heading = { ...newElement('text'), x: base.x + 2, y: base.y + 2, width: base.width - 4, height: 5, name: `כותרת ${label}`, text: label, fontSize: 3, color: '#f5dfad', group };
  const content: BoardElement = { ...newElement('text'), name: `תוכן ${label}`, binding, text: '', color: '#fff5de', group,
    ...(headed ? { x: base.x + 2, y: base.y + 9, width: base.width - 4, height: base.height - 11 } : { x: base.x + 2, y: base.y + 1.5, width: base.width - 4, height: base.height - 3 }),
    fontSize: binding === 'zmanim' ? 1.8 : headed ? 2.6 : binding === 'analog' ? 4 : 3,
    ...(['zmanim', 'prayers', 'lessons'].includes(binding) ? { rowsPerPage: binding === 'zmanim' ? 13 : 6 } : {}),
    ...(binding === 'zmanim' ? { zmanKeys: [...ZMAN_DISPLAY_KEYS] } : {}) };
  return [fill, frame, ...(headed ? [heading] : []), content];
}

/** The heading a frame gets for what it shows. */
export const BINDING_HEADINGS: Record<ElementBinding, string> = { ...BINDING_LABELS, prayers: 'זמני תפילות', lessons: 'שיעורי תורה', fast: 'זמני הצום', shabbatTimes: 'זמני השבת', shabbatDay: 'שבת קודש' };
/** Content that is a list or a paragraph: what a tall, headed frame is for. */
const FRAME_CONTENT: ElementBinding[] = ['prayers', 'lessons', 'zmanim', 'announcements', 'seasonal'];
const LISTS: ElementBinding[] = ['prayers', 'lessons', 'zmanim'];

/** A section's own parts: its one live content, its one heading, and the frame they stand in. */
function frameParts(all: BoardElement[], ids: string[], content?: BoardElement) {
  const mine = all.filter(x => ids.includes(x.id));
  const bound = mine.filter(x => x.binding);
  // A heading stands above what it heads: words under the content ("ברוכים הבאים" under the parasha) are words of their own.
  const headings = mine.filter(x => x.kind === 'text' && !x.binding && (!content || x.y + x.height / 2 <= content.y));
  const frames = mine.filter(holds).sort((a, b) => areaOf(b) - areaOf(a));
  return { own: bound.length === 1, heading: headings.length === 1 ? headings[0] : undefined, frame: frames[0] };
}

/**
 * Whether content wants a plain panel in this frame: an arch drawn with the
 * lines of three prayers or shiurim, showing anything else.
 */
/** One line that shrinks to fit its box (a name, a date, the parasha). */
const ONE_LINE: ElementBinding[] = ['title', 'date', 'occasion', 'parasha', 'dafYomi', 'amudYomi', 'seasonal', 'clock'];

/**
 * The type size and the rows for content in a box of this size - the box
 * stays as it was: the day's times put in the parasha's wide frame fill that
 * frame, in rows that read, not in the parasha's letters, which are four rows
 * tall each. Content of the same kind (a list for a list, a line for a line)
 * keeps the size the gabbai gave it.
 */
export function fitContent(e: BoardElement, from: ElementBinding | undefined, to: ElementBinding): Partial<BoardElement> {
  const h = e.height;
  const kind = (b?: ElementBinding) => !b ? '' : LISTS.includes(b) ? 'list' : ONE_LINE.includes(b) ? 'line' : b === 'analog' || b === 'logos' ? 'picture' : 'text';
  const same = kind(from) === kind(to);
  if (kind(to) === 'list') {
    const rows = same && e.rowsPerPage ? e.rowsPerPage : Math.max(2, Math.min(to === 'zmanim' ? 13 : 8, Math.floor(h / 4.6)));
    return { rowsPerPage: rows, fontSize: same ? e.fontSize : Math.round(Math.min(3.6, (h / rows) * 0.6) * 10) / 10 };
  }
  if (same) return {};
  if (kind(to) === 'line') return { fontSize: Math.round(Math.min(10, h * 0.6) * 10) / 10 };
  if (kind(to) === 'text') return { fontSize: Math.round(Math.min(3.2, Math.max(1.6, h / 8)) * 10) / 10 };
  return {};
}

function retarget(e: BoardElement, binding: ElementBinding, frame?: BoardElement): BoardElement {
  const { zmanKeys: _z, rowsPerPage: _r, backdrop: _b, ...rest } = e;
  const alternates = rest.alternates?.filter(b => b !== binding);
  return { ...rest, binding, name: BINDING_LABELS[binding], ...(alternates?.length ? { alternates } : { alternates: undefined, alternateSeconds: undefined }),
    // In the kit's own look: its ink and font, no panel behind - that one is the gabbai's to switch on.
    ...fitContent(e, e.binding, binding) };
}
/** The heading of a frame, worded for what it shows - in turns, when it takes turns. */
function headingFor(h: BoardElement, content: BoardElement): BoardElement {
  const all = [content.binding!, ...(content.alternates ?? [])];
  const { alternateTexts: _t, ...rest } = h;
  return { ...rest, text: BINDING_HEADINGS[content.binding!], name: `כותרת ${BINDING_LABELS[content.binding!]}`,
    ...(all.length > 1 ? { alternateTexts: all.map(b => BINDING_HEADINGS[b]), alternateSeconds: content.alternateSeconds ?? 20 } : { alternateSeconds: undefined }) };
}

/**
 * A frame of the board made to show something else: the arch of the prayers
 * showing the day's times. The frame and its look stay; the content changes,
 * and with it the heading, when the frame is the content's own.
 */
export function setContent(all: BoardElement[], id: string, binding: ElementBinding): BoardElement[] {
  const e = all.find(x => x.id === id);
  if (!e || e.binding === binding) return all;
  // Words written by hand ("שבת שלום") made live: in their own place, size and letters - nothing around them changes.
  if (!e.binding) {
    if (e.kind !== 'text') return all;
    // Its words are kept (the board does not show them): "טקסט קבוע" brings them back (setFixedText).
    const { alternateTexts: _t, ...plain } = e;
    return all.map(x => x.id === id ? retarget(plain, binding) : x);
  }
  const { own, heading, frame } = frameParts(all, sectionOf(all, id), e);
  const content = retarget(e, binding, frame);
  return all.map(x =>
    x.id === e.id ? content
    : own && x.id === heading?.id ? headingFor(x, content)
    : own && x.id === frame?.id && x.id !== e.id ? { ...x, name: `מסגרת ${BINDING_LABELS[binding]}` }
    : x);
}

/**
 * Live content made words written by hand again: the words it had before it
 * was made live ("שבת שלום"), else the name of what it showed - to write over.
 */
export function setFixedText(all: BoardElement[], id: string): BoardElement[] {
  const e = all.find(x => x.id === id);
  if (!e?.binding || e.kind !== 'text') return all;
  const { binding, alternates: _a, alternateSeconds: _s, zmanKeys: _z, rowsPerPage: _r, scroll: _c, ...plain } = e;
  const text = plain.text.trim() ? plain.text : BINDING_HEADINGS[binding];
  return all.map(x => x.id === id ? { ...plain, text, name: 'טקסט' } : x);
}

/**
 * The live contents by what they are about, as the gabbai looks for them -
 * the one order of every list where content is chosen.
 */
export const BINDING_GROUPS: readonly (readonly [string, readonly ElementBinding[]])[] = [
  ['פרשה ולימוד', ['parasha', 'dafYomi', 'amudYomi', 'footer', 'shabbatTitle', 'shabbatDay']],
  ['תפילות, שיעורים וזמנים', ['prayers', 'lessons', 'zmanim', 'seasonal']],
  ['תאריך ושעה', ['date', 'clock', 'analog']],
  ['שבת, חג וצום', ['shabbat', 'shabbatTimes', 'shabbatIn', 'shabbatOut', 'fast', 'occasion', 'occasionText', 'occasionPictures', 'chanukiah', 'chanukahNight']],
  ['בית הכנסת', ['title', 'announcements', 'logos', 'rabbiCard']],
];

/**
 * A frame that takes turns: its content, then each of these, for `seconds`
 * each - the notices and the shiurim in one arch. Its heading takes the same
 * turns. No alternates: the frame shows its one content again.
 */
export function setAlternates(all: BoardElement[], id: string, alternates: ElementBinding[], seconds: number): BoardElement[] {
  const e = all.find(x => x.id === id);
  if (!e?.binding) return all;
  const list = [...new Set(alternates)].filter(b => b !== e.binding).slice(0, 5);
  const content: BoardElement = list.length
    ? { ...e, alternates: list, alternateSeconds: Math.round(Math.max(5, Math.min(300, seconds))) }
    : { ...e, alternates: undefined, alternateSeconds: undefined };
  const { own, heading } = frameParts(all, sectionOf(all, id), e);
  return all.map(x => x.id === e.id ? content : own && x.id === heading?.id ? headingFor(x, content) : x);
}

/** Which of its turns a frame (or its heading) is on now. */
export const turnOf = (count: number, seconds: number | undefined, now: Date) =>
  count > 1 ? Math.floor(now.getTime() / ((seconds ?? 20) * 1000)) % count : 0;

/**
 * A new frame in the board's own look: a copy of its finest frame that holds
 * a list (the arch of the prayers, say), showing the content asked for, in
 * the middle of the board to be sent to its place. Null when the board has no
 * such frame to copy - then a plain box (liveBox) it is.
 */
export function styledBox(all: BoardElement[], binding: ElementBinding, like?: string): BoardElement[] | null {
  const chosen = like ? all.find(e => e.id === like && e.binding) : undefined;
  const found = chosen
    // The frame asked for ("בסגנון של"): its picture and what is drawn with it, and this one content - not its neighbours'.
    ? (() => {
        const ids = sectionOf(all, chosen.id);
        return frameParts(all, ids).frame ? { e: chosen, ids: ids.filter(id => id === chosen.id || !all.find(x => x.id === id)?.binding) } : undefined;
      })()
    : all
      .filter(e => e.binding && FRAME_CONTENT.includes(e.binding) && !e.hidden)
      .map(e => ({ e, ids: sectionOf(all, e.id) }))
      .filter(({ ids }) => { const p = frameParts(all, ids); return p.own && p.frame; })
      .sort((a, b) => areaOf(boundsOf(all, b.ids)) - areaOf(boundsOf(all, a.ids)))[0];
  if (!found) return null;
  const source = found;
  const { heading, frame } = frameParts(all, source.ids);
  const box = boundsOf(all, source.ids);
  const dx = 50 - box.width / 2 - box.x;
  const group = elementId();
  return all.filter(x => source.ids.includes(x.id)).map(x => {
    const copy: BoardElement = { ...structuredClone(x), id: elementId(), group, hidden: false, locked: false, x: x.x + dx };
    if (x.id === source.e.id) {
      const { alternates: _a, alternateSeconds: _s, ...plain } = copy;
      return retarget(plain, binding, frame);
    }
    if (x.id === heading?.id) {
      const { alternateTexts: _t, alternateSeconds: _s, ...plain } = copy;
      return { ...plain, text: BINDING_HEADINGS[binding], name: `כותרת ${BINDING_LABELS[binding]}` };
    }
    return { ...copy, name: `${x.name} (${BINDING_LABELS[binding]})` };
  });
}

/** New content on the board: in the board's look when it has one to copy, otherwise in a box of its own. */
export const addContent = (all: BoardElement[], binding: ElementBinding, like?: string) => styledBox(all, binding, like) ?? plainBox(all, binding) ?? liveBox(binding);

/** The board's own letters: the ink, font and weight most of its live content wears. */
function boardInk(all: BoardElement[]) {
  const texts = all.filter(e => e.kind === 'text' && !e.hidden);
  if (!texts.length) return null;
  const most = <T,>(f: (e: BoardElement) => T) => {
    const counts = new Map<T, number>();
    for (const e of texts) counts.set(f(e), (counts.get(f(e)) ?? 0) + 1);
    return [...counts.entries()].sort((a, b) => b[1] - a[1])[0][0];
  };
  return { color: most(e => e.color), font: most(e => e.font), weight: most(e => e.weight) };
}

/**
 * A board with no frame of its own to copy: the content in the board's own
 * letters, a heading over it, and nothing behind - not a dark box from another
 * board. Null on an empty board (then liveBox, with a box to stand in).
 */
function plainBox(all: BoardElement[], binding: ElementBinding): BoardElement[] | null {
  const ink = boardInk(all);
  if (!ink) return null;
  return liveBox(binding)
    .filter(e => e.kind === 'text')
    .map(e => ({ ...e, color: ink.color, ...(ink.font ? { font: ink.font } : {}), ...(ink.weight ? { weight: ink.weight } : {}) }));
}

/**
 * Content put into a frame already on the board, beside what it shows - the
 * daf yomi under the parasha. The content there gives up the lower part of its
 * room, and the new one stands in it in the same letters; both are the frame's.
 */
export function addIntoFrame(all: BoardElement[], contentId: string, binding: ElementBinding): BoardElement[] {
  const content = all.find(e => e.id === contentId);
  if (!content?.binding || content.locked) return all;
  const lists = LISTS.includes(binding) || binding === 'announcements';
  const share = lists ? 0.5 : 0.32;
  const room = Math.max(4, content.height * share);
  const kept = content.height - room - 0.5;
  const rows = content.rowsPerPage ? Math.max(1, Math.floor(content.rowsPerPage * (kept / content.height))) : undefined;
  const shrunk: BoardElement = { ...content, height: kept, ...(rows ? { rowsPerPage: rows } : {}) };
  const fit = fitContent({ ...content, height: room, rowsPerPage: undefined }, undefined, binding);
  const added: BoardElement = {
    ...newElement('text'),
    name: BINDING_LABELS[binding], binding, text: '',
    x: content.x, y: content.y + kept + 0.5, width: content.width, height: room,
    color: content.color, group: content.group,
    ...(content.font ? { font: content.font } : {}), ...(content.weight ? { weight: content.weight } : {}),
    ...(content.align ? { align: content.align } : {}),
    ...fit,
    fontSize: Math.min(fit.fontSize ?? content.fontSize, content.fontSize),
  };
  // Above everything of its frame, so the frame never covers it.
  const ids = sectionOf(all, contentId);
  const last = Math.max(...ids.map(id => all.findIndex(e => e.id === id)));
  const next = all.map(e => (e.id === contentId ? shrunk : e));
  return [...next.slice(0, last + 1), added, ...next.slice(last + 1)];
}

export interface SavedElementSet { id: string; name: string; elements: BoardElement[] }
export const MAX_ELEMENT_SETS = 24;
export function normalizeElementLibrary(raw: unknown): SavedElementSet[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw.slice(0, MAX_ELEMENT_SETS).flatMap(v => {
    if (!v || typeof v !== 'object' || typeof v.id !== 'string' || !/^[\w-]{1,80}$/.test(v.id) || seen.has(v.id) || typeof v.name !== 'string' || !v.name.trim()) return [];
    const elements = normalizeElements(v.elements);
    if (!elements.length) return [];
    seen.add(v.id);
    return [{ id: v.id, name: v.name.trim().slice(0, 80), elements }];
  });
}

export function exportElementSet(elements: BoardElement[]) {
  return JSON.stringify({ format: 'new-shul-elements', version: elements.some(e=>e.zmanKeys || ['parasha','dafYomi','amudYomi','seasonal'].includes(e.binding??''))?3:elements.some(e=>e.sourceMask)?2:1, elements: normalizeElements(elements) }, null, 2);
}
export function importElementSet(text: string): BoardElement[] {
  if (text.length > 15_000_000) throw new Error('קובץ החלקים גדול מדי');
  const raw = JSON.parse(text);
  if (raw?.format !== 'new-shul-elements' || ![1,2,3].includes(raw?.version) || !Array.isArray(raw.elements)) throw new Error('זה אינו קובץ חלקים של הלוח');
  const elements = normalizeElements(raw.elements);
  if (!elements.length || elements.length !== raw.elements.length) throw new Error('קובץ החלקים אינו תקין');
  const groups = new Map<string, string>();
  return elements.map(e => {
    if (e.group && !groups.has(e.group)) groups.set(e.group, elementId());
    return { ...e, id: elementId(), group: e.group ? groups.get(e.group)! : null };
  });
}

export function elementStyle(e: BoardElement): CSSProperties {
  return { position: 'absolute', left: `${e.x}%`, top: `${e.y}%`, width: `${e.width}%`, height: `${e.height}%`, opacity: e.opacity, transform: `rotate(${e.rotation}deg)`, color: e.color, display: e.hidden ? 'none' : 'flex', alignItems: 'center', justifyContent: 'center',
    ...((e.kind === 'image' || e.kind === 'frame') && e.image && e.imageTune ? {filter:`hue-rotate(${e.imageTune.hue}deg) saturate(${e.imageTune.saturation}) brightness(${e.imageTune.brightness})`} : {}),
    ...(e.backdrop ? backdropStyle(e.color) : {}) };
}

/**
 * The plain panel behind content: parchment under dark ink, night under
 * light ink, its edge feathered into the art rather than drawn as a box.
 */
export function backdropStyle(ink: string): CSSProperties {
  const hex = /^#([\da-f]{6})/i.exec(ink)?.[1] ?? 'ffffff';
  const [r, g, b] = [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16));
  const dark = 0.299 * r + 0.587 * g + 0.114 * b < 128;
  const panel = dark ? 'rgba(247, 239, 222, 0.96)' : 'rgba(13, 24, 44, 0.92)';
  return { background: panel, borderRadius: '1.2cqh', boxShadow: `0 0 1cqh 0.9cqh ${panel}`, boxSizing: 'border-box', padding: '0.4cqh 0.6cqw' };
}

/** The eight handles of a selection: its sides and its corners. */
export const RESIZE_HANDLES = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const;
export type ResizeHandle = typeof RESIZE_HANDLES[number];
/**
 * The selection stretched or narrowed from one of its handles: its box takes
 * the new edge, and every part in it keeps its place and share within the box
 * - an arch with its heading and content grows as one. Never past the board,
 * never thinner than 1%.
 */
/**
 * A drag of a handle that keeps the proportions (a picture with "שמירת יחס"):
 * the side moved sets the scale, and the other side follows it - from the
 * corner the handle is nearest, so the far corner stays where it was.
 */
export function ratioResize(handle: ResizeHandle, b: Rect, dx: number, dy: number): { handle: ResizeHandle; dx: number; dy: number } {
  const v = handle.includes('n') ? 'n' : handle.includes('s') ? 's' : '';
  const h = handle.includes('w') ? 'w' : handle.includes('e') ? 'e' : '';
  const f = h ? (b.width + (h === 'e' ? dx : -dx)) / b.width : (b.height + (v === 's' ? dy : -dy)) / b.height;
  const width = b.width * Math.max(0.05, f), height = b.height * Math.max(0.05, f);
  const V = v || 's', H = h || 'e';
  return { handle: `${V}${H}` as ResizeHandle, dx: H === 'e' ? width - b.width : b.width - width, dy: V === 's' ? height - b.height : b.height - height };
}
export function resizeElements(all: BoardElement[], ids: string[], handle: ResizeHandle, dx: number, dy: number): BoardElement[] {
  const chosen = all.filter(e => ids.includes(e.id));
  if (!chosen.length || chosen.some(e => e.locked)) return all;
  const b = boundsOf(all, ids);
  let left = b.x, top = b.y, right = b.x + b.width, bottom = b.y + b.height;
  if (handle.includes('w')) left = Math.max(0, Math.min(right - 1, left + dx));
  if (handle.includes('e')) right = Math.min(100, Math.max(left + 1, right + dx));
  if (handle.includes('n')) top = Math.max(0, Math.min(bottom - 1, top + dy));
  if (handle.includes('s')) bottom = Math.min(100, Math.max(top + 1, bottom + dy));
  if(chosen.some(e=>e.shape==='circle')){
    const ratio=b.width/b.height;
    let w=handle.includes('e')||handle.includes('w')?right-left:(bottom-top)*ratio;
    let h=w/ratio;
    const maxW=handle.includes('w')?right:100-left,maxH=handle.includes('n')?bottom:100-top;
    const scale=Math.min(1,maxW/w,maxH/h);w*=scale;h*=scale;
    if(handle.includes('w'))left=right-w;else right=left+w;
    if(handle.includes('n'))top=bottom-h;else bottom=top+h;
  }
  const sx = (right - left) / b.width, sy = (bottom - top) / b.height;
  return all.map(e => !ids.includes(e.id) ? e : {
    ...e,
    x: left + (e.x - b.x) * sx, y: top + (e.y - b.y) * sy,
    width: Math.max(1, e.width * sx), height: Math.max(1, e.height * sy),
  });
}

/** A frame of live content on the board, as the gabbai knows it: by its heading, and where it stands. */
export interface LiveFrame { e: BoardElement; ids: string[]; binding: ElementBinding; title: string; side: ElementSide }
/** Every piece of live content, with the frame it stands in, named by its heading where it has its own. */
export function liveFrames(all: BoardElement[]): LiveFrame[] {
  return all.filter(e => e.binding).map(e => {
    const ids = sectionOf(all, e.id);
    const heading = all.find(x => ids.includes(x.id) && x.kind === 'text' && !x.binding && x.text.trim());
    const shared = all.filter(x => ids.includes(x.id) && x.binding).length > 1;
    return { e, ids, binding: e.binding!, title: !shared && heading ? heading.text : BINDING_LABELS[e.binding!], side: sideOf(boundsOf(all, ids)) };
  });
}


/**
 * Words written on the board by hand - "שבת שלום", "ברוכים הבאים", the line
 * under the board's name - that live content can take the place of: every
 * plain text, but the heading of a frame of live content ("זמני תפילות").
 */
export interface FixedText { e: BoardElement; ids: string[]; title: string; side: ElementSide }
export function fixedTexts(all: BoardElement[]): FixedText[] {
  return all.filter(e => e.kind === 'text' && !e.binding && !e.hidden && e.text.trim()).flatMap(e => {
    const section = sectionOf(all, e.id);
    if (all.some(x => section.includes(x.id) && x.binding)) return [];
    const words = e.text.replace(/\s+/g, ' ').trim();
    return [{ e, ids: [e.id], title: words.length > 28 ? `${words.slice(0, 27)}…` : words, side: sideOf(e) }];
  });
}

/**
 * The frames a new one can be a copy of ("בסגנון של"): every frame drawn on
 * the board that holds live content - the arch of a side, the wide frame of
 * the middle - once each, named by what it shows.
 */
export function styleSources(all: BoardElement[]): LiveFrame[] {
  const seen = new Set<string>();
  return liveFrames(all).filter(f => {
    if (f.e.hidden) return false;
    const frame = frameParts(all, f.ids).frame;
    if (!frame || seen.has(frame.id)) return false;
    seen.add(frame.id);
    return true;
  });
}

/**
 * Two frames exchange what they show: the frames stay where they are, in
 * their own look, and each content takes the shape, size and heading of the
 * frame it comes into - the daily amud in the wide frame of the middle, the
 * parasha in the arch. What shares a frame (the date under the parasha) stays.
 */
export function swapContent(all: BoardElement[], aId: string, bId: string): BoardElement[] {
  const a = all.find(e => e.id === aId), b = all.find(e => e.id === bId);
  if (!a?.binding || !b?.binding || aId === bId || a.locked || b.locked) return all;
  const into = (slot: BoardElement, from: BoardElement): BoardElement => {
    const { alternates: _a, alternateSeconds: _s, zmanKeys: _z, scroll: _c, ...plain } = slot;
    return {
      ...retarget(plain, from.binding!),
      ...(from.alternates?.length ? { alternates: from.alternates.filter(x => x !== from.binding), alternateSeconds: from.alternateSeconds } : {}),
      ...(from.zmanKeys ? { zmanKeys: from.zmanKeys } : {}),
      ...(from.scroll ? { scroll: from.scroll } : {}),
    };
  };
  const newA = into(a, b), newB = into(b, a);
  const pa = frameParts(all, sectionOf(all, aId), a), pb = frameParts(all, sectionOf(all, bId), b);
  return all.map(x =>
    x.id === aId ? newA
    : x.id === bId ? newB
    : pa.own && x.id === pa.heading?.id ? headingFor(x, newA)
    : pb.own && x.id === pb.heading?.id ? headingFor(x, newB)
    : pa.own && x.id === pa.frame?.id ? { ...x, name: `מסגרת ${BINDING_LABELS[newA.binding!]}` }
    : pb.own && x.id === pb.frame?.id ? { ...x, name: `מסגרת ${BINDING_LABELS[newB.binding!]}` }
    : x);
}

const LIGHT_INK = '#fff5de';
const DARK_INK = '#2b2118';

/**
 * New text that could not be read where it stands - black letters, or a
 * light board's brown, put on a dark board - in letters that can. What is
 * behind it: the nearest coloured box under it; on a picture, the letters
 * already written on that picture tell its tone (light letters, a dark
 * picture), else the board's own. It gets those letters when they read
 * there, else plain light or dark. A part with its own panel behind it
 * (backdrop) is always read; untouched.
 */
export function readableInk(added: BoardElement[], all: BoardElement[]): BoardElement[] {
  const fresh = new Set(added.map(e => e.id));
  return added.map(e => {
    const fix = inkFor(e, all, fresh);
    return fix ? { ...e, color: fix.color } : e;
  });
}

const BLACK: Rgba = [0, 0, 0, 1], WHITE: Rgba = [255, 255, 255, 1];
const isLight = (c: Rgba) => contrast(c, BLACK) > contrast(c, WHITE);
const covers = (x: BoardElement, px: number, py: number) => px >= x.x && px <= x.x + x.width && py >= x.y && py <= x.y + x.height;
const centre = (x: BoardElement) => [x.x + x.width / 2, x.y + x.height / 2] as const;
const written = (x: BoardElement) => x.kind === 'text' && !x.hidden && !x.backdrop && parseColour(x.color)?.[3] !== 0;

/**
 * The letters a text would read in where it stands, when its own do not;
 * null when they do. `sure`: what is behind it is known - a coloured box, or
 * a picture with two or more texts on it in one tone - not only guessed
 * from the board's letters as a whole.
 */
function inkFor(e: BoardElement, all: BoardElement[], fresh: Set<string>): { color: string; sure: boolean } | null {
  const fg = e.kind === 'text' && !e.backdrop ? parseColour(e.color) : null;
  if (!fg || fg[3] === 0) return null;
  const others = all.filter(x => !fresh.has(x.id));
  const at = all.findIndex(x => x.id === e.id);
  const below = (at >= 0 ? all.slice(0, at) : all).filter(x => !fresh.has(x.id) || x.kind !== 'text');
  const [cx, cy] = centre(e);
  let bg: Rgba | null = null;
  let ink = boardInk(others.filter(written))?.color ?? null;
  let sure = false;
  for (const x of [...below].reverse()) {
    if (x.hidden || !covers(x, cx, cy)) continue;
    if (x.kind === 'image') {
      // Letters with a shadow of their own were set over a busy part of the picture (the blessings on the velvet): they say nothing of its tone.
      const on = others.filter(t => written(t) && !t.shadow && covers(x, ...centre(t)));
      const local = boardInk(on);
      if (local) {
        ink = local.color;
        sure = on.filter(t => t.color === local.color).length >= 2;
      }
      break;
    }
    const fill = x.kind === 'box' ? parseColour(x.fill) : null;
    if (fill && fill[3] * x.opacity >= 0.6) { bg = fill; sure = true; break; }
  }
  const inkRgba = ink ? parseColour(ink) : null;
  // Nothing coloured under it: dark where the letters around are light.
  const behind = bg ?? (inkRgba && inkRgba[3] > 0 ? (isLight(inkRgba) ? [20, 30, 46, 1] as Rgba : [243, 234, 216, 1] as Rgba) : null);
  if (!behind || contrast(fg, behind) >= MIN_CONTRAST) return null;
  return { color: inkRgba && contrast(inkRgba, behind) >= MIN_CONTRAST ? ink! : isLight(behind) ? DARK_INK : LIGHT_INK, sure };
}

/** What only the board's own art can show - its name, its clocks - is not judged among the others: it stands on plaques of its own. */
const OWN_PLAQUE: ElementBinding[] = ['title', 'clock', 'analog', 'footer', 'logos', 'occasionPictures', 'chanukiah', 'rabbiCard'];

/** The live parts and texts already on the board that surely cannot be read where they stand, each with the letters it would read in. */
export function unreadableParts(all: BoardElement[]): Array<{ e: BoardElement; color: string }> {
  return all.flatMap(e => {
    // Letters given a shadow of their own were set to stand out on the picture as they are ("חנוכה שמח" in gold on the navy).
    if (e.kind !== 'text' || e.hidden || e.locked || e.shadow || (!e.binding && !e.text.trim()) || (e.binding && OWN_PLAQUE.includes(e.binding))) return [];
    const fix = inkFor(e, all, new Set([e.id]));
    return fix?.sure ? [{ e, color: fix.color }] : [];
  });
}

/** New content in the gabbai's own letters, where set ("ברירת מחדל לתוכן חדש"): the text of what was added, not its frame. */
export function withDefaults(added: BoardElement[], d: ElementDefaults): BoardElement[] {
  return added.map(e => e.kind !== 'text' ? e : {
    ...e,
    ...(d.color ? { color: d.color } : {}),
    ...(d.font ? { font: d.font } : {}),
    ...(d.weight ? { weight: d.weight } : {}),
    ...(d.scale !== 1 ? { fontSize: Math.round(e.fontSize * d.scale * 100) / 100 } : {}),
  });
}

export const FRAME_WIDTH_MIN = .25, FRAME_WIDTH_MAX = 4;
/** Set the thickness of these frames (1 = natural); other parts are untouched. */
export function setFrameWidth(all: BoardElement[], ids: string[], width: number): BoardElement[] {
  const w = Math.round(Math.min(FRAME_WIDTH_MAX, Math.max(FRAME_WIDTH_MIN, Number.isFinite(width) ? width : 1)) * 100) / 100;
  return all.map(e => e.kind === 'frame' && ids.includes(e.id) ? (w === 1 ? (({ frameWidth: _, ...r }) => r)(e) : { ...e, frameWidth: w }) : e);
}
