import { useEffect, useState } from 'react';

/**
 * The colour of a page's own ground, for the strip at its foot (TvSignature):
 * plain, with nothing painted on it - the gabbai, 7.12.2026: no gold branches
 * behind the rabbi's card, the words straight on the background. Worked out
 * from the foot of the page's picture: its darker part is what it is made of
 * (the velvet, the wood, the stone), its bright part the gold laid on it.
 */
export function baseColour(pixels: Uint8ClampedArray): [number, number, number] | null {
  const all: [number, number, number, number][] = [];
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    if (pixels[i + 3] < 200) continue;
    const [r, g, b] = [pixels[i], pixels[i + 1], pixels[i + 2]];
    all.push([0.299 * r + 0.587 * g + 0.114 * b, r, g, b]);
  }
  if (!all.length) return null;
  all.sort((a, b) => a[0] - b[0]);
  // The ground: between the deepest shadows and the gilding.
  const band = all.slice(Math.floor(all.length * 0.2), Math.max(Math.floor(all.length * 0.2) + 1, Math.floor(all.length * 0.5)));
  const avg = (k: 1 | 2 | 3) => Math.round(band.reduce((s, p) => s + p[k], 0) / band.length);
  return [avg(1), avg(2), avg(3)];
}

const KNOWN = new Map<string, string | null>();

/** The ground's colour of a picture, as CSS ("rgb(…)"), once it has loaded; null until then or for none. */
export function useFootColour(url: string | null): string | null {
  const [, redraw] = useState(0);
  useEffect(() => {
    if (!url || KNOWN.has(url)) return;
    let live = true;
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = 96, h = 54;
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('no canvas');
        ctx.drawImage(img, 0, 0, w, h);
        // The foot of the picture, its last sixth.
        const rgb = baseColour(ctx.getImageData(0, Math.round(h * 0.83), w, h - Math.round(h * 0.83)).data);
        KNOWN.set(url, rgb ? `rgb(${rgb.join(', ')})` : null);
      } catch {
        KNOWN.set(url, null);
      }
      if (live) redraw((n) => n + 1);
    };
    img.onerror = () => KNOWN.set(url, null);
    img.src = url;
    return () => { live = false; };
  }, [url]);
  return url ? KNOWN.get(url) ?? null : null;
}
