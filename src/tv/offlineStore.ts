/**
 * The box's own store, for a day with no internet (the app's OfflineStore,
 * from app 1.44).
 *
 * The board lives on the website and the APK carries a copy of it for when
 * the website is out of reach (remoteBoard.ts) - two origins, each with a
 * storage the other cannot read. So after a power cut with no internet the
 * APK's copy came up with whatever it had read itself, long ago: not the
 * day's prayers, not the gabbai's design; and with none of a kit's pictures,
 * which are files of the website. Through the app, both copies keep what they
 * read in one place on the box, and the board's pictures are fetched into it
 * while there is internet.
 *
 * On a box with an older app, and in a browser, none of this is there: every
 * function here answers "nothing" and the board is as it was.
 */

interface OfflineNative {
  putData?(key: string, value: string): boolean;
  getData?(key: string): string;
  cachePictures?(json: string): boolean;
  online?(): boolean;
}

function native(): OfflineNative | null {
  try {
    return (window as { ShulTvNative?: OfflineNative }).ShulTvNative ?? null;
  } catch {
    return null;
  }
}

/** Kept on the box (in the background; nothing waits for it). */
export function keepOnBox(key: string, value: string): void {
  try {
    native()?.putData?.(key, value);
  } catch {
    /* an app without the store: the page's own storage is all there is */
  }
}

/** What either copy of the board kept on the box under the key, or null. */
export function readFromBox(key: string): string | null {
  try {
    return native()?.getData?.(key) || null;
  } catch {
    return null;
  }
}

/** Whether the box has internet that answers; null where it cannot be asked (a browser, an older app). */
export function boxOnline(): boolean | null {
  try {
    const n = native();
    return typeof n?.online === "function" ? Boolean(n.online()) : null;
  } catch {
    return null;
  }
}

/** A picture of the board: one of the website's painted pictures, or one the synagogue uploaded. */
const PICTURE = /^(?:\/new-shul-assets\/[\w.-]{1,200}|https:\/\/[a-z0-9.-]{1,120}\/storage\/v1\/object\/public\/community-media\/[\w./-]{1,300})$/;

/**
 * Every picture in what the board was given - its design (all of its pages,
 * kits and occasions: tomorrow may be another's day), the synagogue's logos,
 * a notice's picture - wherever in it they are written.
 */
export function boardPictures(...sources: unknown[]): string[] {
  return picturesIn(sources);
}

/**
 * The same, with each value first turned into the address the board will
 * load (`resolve`): a frame or a ready background is written down by name
 * ("frame:<id>", "backdrop:<id>") and becomes a file of the website only when
 * drawn, so by its name alone it was never kept. The names are turned by the
 * caller - the pictures' modules import images, and this one must not.
 */
export function picturesIn(sources: unknown[], resolve: (value: string) => string | null = (v) => v): string[] {
  const found = new Set<string>();
  const walk = (v: unknown, depth: number): void => {
    if (depth > 14 || found.size >= 400) return;
    if (typeof v === "string") {
      if (v.length >= 520) return;
      const at = resolve(v);
      if (at && at.length < 520 && PICTURE.test(at)) found.add(at);
      return;
    }
    if (Array.isArray(v)) {
      for (const x of v) walk(x, depth + 1);
      return;
    }
    if (v && typeof v === "object") for (const x of Object.values(v)) walk(x, depth + 1);
  };
  for (const s of sources) walk(s, 0);
  return [...found].sort();
}

let lastKept = "";
/** The board's pictures, fetched into the box while there is internet. The same list is not sent twice. */
export function keepPicturesOnBox(pictures: string[]): void {
  const n = native();
  if (typeof n?.cachePictures !== "function" || !pictures.length) return;
  const json = JSON.stringify(pictures);
  if (json === lastKept) return;
  lastKept = json;
  try {
    n.cachePictures(json);
  } catch {
    lastKept = "";
  }
}
