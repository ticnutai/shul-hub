/**
 * The occasion's pictures as the frame shows them in turn (occasionPictures):
 * a wide photo fills the frame alone; photos taken upright stand side by side,
 * up to four, each in a small frame of its own, so a wide frame is not left
 * with one narrow picture and empty sides (the gabbai, 6.12.2026). A last
 * upright left alone is joined by uprights from the start.
 *
 * `ratio` is width / height; the frame's too. A picture whose size is not yet
 * known is left alone.
 */
export interface PictureSize {
  src: string;
  ratio: number | null;
  /** A short film (media.ts): always alone in the frame, the whole of it. */
  video?: boolean;
}

const MAX_TOGETHER = 4;
/** A little wider than the frame still fits: each is cut a touch at its top and foot. */
const SLACK = 1.15;

const upright = (p: PictureSize, frame: number) => !p.video && p.ratio !== null && Math.round(frame / p.ratio) >= 2;

export function pictureGroups(pics: PictureSize[], frame: number): PictureSize[][] {
  const groups: PictureSize[][] = [];
  let open: PictureSize[] = [];
  const width = (g: PictureSize[]) => g.reduce((s, p) => s + (p.ratio ?? 0), 0);
  const close = () => {
    if (open.length) groups.push(open);
    open = [];
  };
  for (const p of pics) {
    if (!upright(p, frame)) {
      close();
      groups.push([p]);
      continue;
    }
    if (open.length >= MAX_TOGETHER || width([...open, p]) > frame * SLACK) close();
    open.push(p);
  }
  close();
  // The last upright alone, or a few: made up from the first uprights, as many as fit.
  const last = groups[groups.length - 1];
  const uprights = pics.filter((p) => upright(p, frame));
  if (last && upright(last[0], frame) && groups.filter((g) => upright(g[0], frame)).length > 1) {
    for (const p of uprights) {
      if (last.length >= MAX_TOGETHER || width([...last, p]) > frame * SLACK) break;
      if (!last.includes(p)) last.push(p);
    }
  }
  return groups;
}
