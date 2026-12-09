import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { galleryGroups, galleryLayout, type Gallery, type GalleryPicture } from './galleries';

/**
 * A screen of pictures on the whole board (galleries.ts): one picture or a
 * collage of several at a time, each in its frame, the next turn every
 * `seconds`. Drawn by TvBoard over the board, under the signature - and above
 * the strip along the foot, when the board keeps one (`foot`, in percent).
 */
export function GalleryStage({ gallery: g, foot = 0, paused = false, corner = false }: { gallery: Gallery; foot?: number; paused?: boolean; /** בס״ד and the logo in the top corner: the pictures start under them. */ corner?: boolean }) {
  const groups = useMemo(() => galleryGroups(g), [g]);
  const layout = galleryLayout(g);
  const [turn, setTurn] = useState(0);
  // The time the collage on show had already had when the board was held: on going on, only the rest of
  // it - as the board's own turn goes on from where it stood (TvApp). Started afresh, the last collage
  // came up a second before the page changed, or not at all after a few holds.
  const spent = useRef(0);
  useEffect(() => {
    if (paused || groups.length < 2) return;
    const each = g.seconds * 1000;
    let started = Date.now() - Math.min(spent.current, each);
    let id = window.setTimeout(function next() {
      spent.current = 0;
      started = Date.now();
      setTurn((t) => (t + 1) % groups.length);
      id = window.setTimeout(next, each);
    }, Math.max(0, each - spent.current));
    return () => {
      window.clearTimeout(id);
      spent.current = Math.min(each, Math.max(0, Date.now() - started));
    };
  }, [paused, groups.length, g.seconds]);
  const group = groups[turn % Math.max(1, groups.length)] ?? [];
  if (!group.length) return null;
  return (
    <div
      className={`tv-gallery is-ground-${g.ground}${g.title ? ' has-title' : ''}${corner && !g.title ? ' under-corner' : ''}`}
      data-testid="tv-gallery"
      data-gallery={g.id}
      data-layout={layout}
      style={{ bottom: `${foot}%` }}
    >
      {g.ground === 'blur' && <img className="tv-gallery-ground" src={group[0].url} alt="" aria-hidden decoding="async" />}
      {g.title && <h2 className="tv-gallery-title">{g.title}</h2>}
      <div key={turn} className={`tv-gallery-grid is-${layout}`}>
        {group.map((p, i) => (
          <Picture key={`${turn}:${i}`} picture={p} gallery={g} style={layout === 'scatter' ? scatterAt(group.length, i) : undefined} />
        ))}
      </div>
    </div>
  );
}

/**
 * Where each picture of the scattered collage lies, and how it leans: left, top, width, height (percent), turn (degrees).
 * Its own places for a screen of three or four pictures (galleryLayout keeps the scatter for them): the first
 * three of the five all lay in the upper half, and the lower half of the board was left bare.
 */
const SCATTER_PLACES: Record<number, number[][]> = {
  3: [
    [33, 5, 34, 52, -2],
    [6, 44, 32, 46, -5],
    [62, 46, 32, 46, 5],
  ],
  4: [
    [6, 6, 34, 44, -4],
    [58, 8, 34, 44, 4],
    [10, 50, 34, 44, 3],
    [54, 48, 34, 45, -4],
  ],
  5: [
    [35, 6, 30, 50, -2],
    [5, 9, 29, 42, -6],
    [66, 11, 29, 42, 5],
    [13, 50, 32, 44, 4],
    [55, 49, 32, 45, -4],
  ],
};
const scatterStyles = (places: number[][]): CSSProperties[] => places.map(([left, top, width, height, turn], i) => ({
  position: 'absolute',
  left: `${left}%`,
  top: `${top}%`,
  width: `${width}%`,
  height: `${height}%`,
  transform: `rotate(${turn}deg)`,
  zIndex: i === 0 ? 5 : 1,
}));
const SCATTER: Record<number, CSSProperties[]> = Object.fromEntries(Object.entries(SCATTER_PLACES).map(([n, places]) => [n, scatterStyles(places)]));
const scatterAt = (count: number, i: number): CSSProperties => {
  const places = SCATTER[count] ?? SCATTER[5];
  return places[i % places.length];
};

function Picture({ picture: p, gallery: g, style }: { picture: GalleryPicture; gallery: Gallery; style?: CSSProperties }) {
  const fit = p.fit ?? g.fit;
  const caption = g.captions && p.caption ? p.caption : null;
  return (
    <figure className={`tv-gallery-cell is-frame-${g.frame} is-fit-${fit}`} style={style}>
      <div className="tv-gallery-pic">
        {/* Seen whole: the rest of its frame is the picture itself, blurred, not an empty band. */}
        {fit === 'contain' && <img className="tv-gallery-fill" src={p.url} alt="" aria-hidden decoding="async" />}
        <img
          className={`tv-gallery-img${g.motion ? ' is-moving' : ''}`}
          src={p.url}
          alt={p.caption ?? ''}
          decoding="async"
          style={{ objectFit: fit, objectPosition: `center ${p.focus ?? 'center'}`, animationDuration: `${g.seconds + 2}s` }}
        />
      </div>
      {caption && <figcaption className="tv-gallery-caption">{caption}</figcaption>}
    </figure>
  );
}
