import { applyDesign, BUILTIN_DESIGNS, type SavedDesign } from './designs';
import { catalogCategory } from './catalogCategories';
import type { TvConfig } from './config';
import { wearForOccasion } from './occasionDesign';
import type { Occasion } from './occasions';

/**
 * The kits the remote offers now, and what choosing one writes.
 *
 * On a festival, Shabbat or any other day of its own, the day's kits: the
 * ready ones and the shared catalogue's of its kind (catalogCategory - on
 * Chanukah the Chanukah kits), and the board's own made for it. Chosen, it is
 * that day's kit for every screen of the synagogue (wearForOccasion), whole:
 * its layout, its parts, its look. On an ordinary day, the five the gabbai
 * starred for the remote in the editor (config.remoteFavorites), or - none
 * starred - the board's own; chosen, the whole board wears it.
 *
 * Written through tv_remote_wear, behind the synagogue's code
 * (20261206160000_tv_remote_kits.sql), as the parts of the settings it
 * changes - the board's previous settings kept as a version to return to.
 */
export interface RemoteKit {
  id: string;
  name: string;
  design: SavedDesign;
  /** The small picture made beforehand for a ready kit (public/new-shul-assets/thumbs) - the menu draws the board itself when there is none. */
  thumb?: string;
}

export interface RemoteKitsNow {
  /** The day of its own on now, or null: an ordinary day. */
  occasion: Occasion | null;
  kits: RemoteKit[];
  /** The kit worn now (by its source's id), if it is one of them. */
  current: string | null;
}

const MAX_FAVORITES = 5;
/** Kits a screen can wear whole: a board of parts. */
const wearable = (d: SavedDesign) => d.values.screenLayout === 'composition' && Boolean(d.values.elements?.length);
/** A kit for a day's main screen: one with its times. A page of pictures alone is not offered as that. */
const withTimes = (d: SavedDesign) => Boolean(d.values.elements?.some((e) => e.binding === 'prayers' || e.binding === 'zmanim' || e.binding === 'shabbat'));
const kit = (d: SavedDesign, own: boolean): RemoteKit => ({
  id: d.id,
  name: d.name.replace(/\s*·\s*חלקים עצמאיים$/, ''),
  design: d,
  ...(own ? (roomPicture(d) ? { thumb: roomPicture(d) } : {}) : { thumb: `/new-shul-assets/thumbs/${d.id}.webp` }),
});
/** A kit painted as a room: its picture, the whole board (roomDesigns.ts) - the board's own copy of one is known by it. */
const roomPicture = (d: SavedDesign) =>
  d.values.elements?.find((e) => e.kind === 'image' && e.x === 0 && e.y === 0 && e.width === 100 && e.height === 100 && e.image)?.image;

export function remoteKitsNow(config: TvConfig, occasion: Occasion | null, catalog: SavedDesign[]): RemoteKitsNow {
  const ready = [...BUILTIN_DESIGNS, ...catalog];
  if (occasion) {
    const category = catalogCategory({ id: occasion.id, name: occasion.name });
    const own = config.designs.filter((d) => d.occasion === occasion.id);
    const worn = config.designs.find((d) => d.id === occasion.design);
    const ofTheDay = category === 'כללי' ? [] : ready.filter((d) => wearable(d) && withTimes(d) && catalogCategory(d) === category);
    // The board's own for this day that are not a copy of one already listed.
    const mine = own.filter((d) => wearable(d) && !ofTheDay.some((r) => r.id === d.from));
    return {
      occasion,
      // The day's name is the row's ("ערכה לחנוכה"): not again before each kit, where it cut the name short.
      kits: [...ofTheDay.map((d) => kit(d, false)), ...mine.map((d) => kit(d, true))].map((k) => ({
        ...k,
        name: (k.name.startsWith(category) ? k.name.slice(category.length).replace(/^\s*[—–-]\s*/, '') : k.name) || k.name,
      })),
      current: worn ? (worn.from && ofTheDay.some((r) => r.id === worn.from) ? worn.from : worn.id) : null,
    };
  }
  const byId = new Map([...ready, ...config.designs].map((d) => [d.id, d] as const));
  const starred = config.remoteFavorites.map((id) => byId.get(id)).filter((d): d is SavedDesign => Boolean(d && wearable(d)));
  const list = starred.length ? starred : config.designs.filter((d) => wearable(d) && !d.occasion);
  return { occasion: null, kits: list.slice(0, MAX_FAVORITES).map((d) => kit(d, config.designs.includes(d))), current: config.remoteBoardKit ?? null };
}

/**
 * What choosing a kit writes to the board's settings: only the parts it
 * changes (tv_remote_wear merges them in).
 */
export function remoteWearChanges(config: TvConfig, occasion: Occasion | null, chosen: SavedDesign): Record<string, unknown> {
  if (occasion) {
    const next = wearForOccasion(config, occasion.id, chosen);
    return { designs: next.designs, occasions: next.occasions };
  }
  const next = applyDesign(config, chosen) as unknown as Record<string, unknown>;
  const before = config as unknown as Record<string, unknown>;
  const changes: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(next)) if (JSON.stringify(v) !== JSON.stringify(before[k])) changes[k] = v;
  return { ...changes, remoteBoardKit: chosen.id };
}
