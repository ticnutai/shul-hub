import type { TvConfig } from './config';
import type { OccasionPage } from './occasions';
import { readPages } from './partPages';
import { dayScreen, readScreens } from './screens';

/**
 * Which of the board's own pages take turns with an occasion's screen
 * (Occasion.alongside).
 *
 * By default an occasion has the board to itself ("רק מסך המועד", display
 * "hold"): on Chanukah, Chanukah's page with the day's prayers and what the
 * prayer adds; on Shabbat, all of Shabbat. A gabbai who wants some of the
 * ordinary pages too ticks them - one, several, all of them ("turns") - and
 * clearing them all is the occasion's page alone again.
 *
 * A board's pages are its part pages (a board of parts, partPages.ts) or the
 * screens built in the composer (screens.ts); a board with neither has no
 * pages to choose, and takes turns with all of itself.
 */
export interface BoardPageChoice {
  id: string;
  name: string;
}

export function boardPageChoices(config: TvConfig): BoardPageChoice[] {
  if (config.screenLayout === 'composition') {
    const pages = readPages(config);
    return pages.length > 1 ? pages.map((p, i) => ({ id: p.id, name: p.name || `עמוד ${i + 1}` })) : [];
  }
  if (!config.screens?.length) return [];
  return readScreens(config).filter((s) => !dayScreen(s)).map((s) => ({ id: s.id, name: s.name }));
}

/**
 * The board's pages allowed beside the occasions on now: null - all of them
 * (an occasion that takes turns and chose none in particular); otherwise
 * those ticked by any of them.
 */
export function allowedBoardPages(pages: OccasionPage[]): Set<string> | null {
  const turning = pages.flatMap((p) => [p.main, ...p.with]).map((a) => a.occasion).filter((o) => o.display === 'turns');
  if (!turning.length || turning.some((o) => !o.alongside)) return null;
  return new Set(turning.flatMap((o) => o.alongside ?? []));
}
