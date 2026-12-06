import { useEffect, useRef } from "react";

import { createBreaker } from "./watchdog";

/**
 * A list of the day - the prayers, the shiurim, the zmanim - kept inside its
 * frame, whatever is in it.
 *
 * Each row has its share of the frame's height (rowsPerPage), and the words
 * are the part's size. A long name ("שיעור העמוד היומי העולמי" with its
 * rabbi under it), or the "הבא" mark's padding narrowing a row, made a row
 * taller than its share, and its last line stood outside the arch (חנוכה,
 * אפי קפיטל, 6.12.2026). So each row is measured, and only a row that runs
 * past its share - or a name past its width - is made smaller, that row
 * alone, to a floor of 60%: the others keep the part's size (the gabbai,
 * 7.12.2026: "רק את החלק הזה... לא את כל התפילות").
 *
 * The same guards as useFitText: the box is observed, not the text; a report
 * of the same size is ignored; a breaker stops it if it ever spins.
 */
const FLOOR = 0.6;
const STEP = 0.05;

const spills = (row: HTMLElement) =>
  row.scrollHeight - row.clientHeight > 1 ||
  // A name that does not break and does not end with "..." running past the row.
  [...row.querySelectorAll<HTMLElement>("span, b, small")].some(
    (s) => s.scrollWidth - s.clientWidth > 1 && getComputedStyle(s).textOverflow !== "ellipsis",
  );

/** `onFloor`: a row still spilling at the smallest size - fewer rows a page, then (BoundElement). */
export function useFitList<T extends HTMLElement>(key: unknown, on = true, onFloor?: () => void) {
  const ref = useRef<T>(null);
  const floorRef = useRef(onFloor);
  floorRef.current = onFloor;
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    let observer: ResizeObserver | undefined;
    const breaker = createBreaker({ name: "התאמת רשימה למסגרת", limit: 40, windowMs: 5_000, onTrip: () => observer?.disconnect() });
    let measuring = false;
    const measure = () => {
      let stuck = false;
      for (const row of [...el.children] as HTMLElement[]) {
        if (row.tagName !== "DIV") continue;
        row.style.setProperty("--row-fit", "1");
        let scale = 1;
        while (scale > FLOOR && spills(row)) {
          scale = Math.round((scale - STEP) * 100) / 100;
          row.style.setProperty("--row-fit", String(scale));
        }
        if (spills(row)) stuck = true;
      }
      if (stuck) floorRef.current?.();
    };
    const fit = () => {
      if (measuring || !breaker.allow()) return;
      measuring = true;
      try {
        measure();
      } finally {
        requestAnimationFrame(() => {
          measuring = false;
        });
      }
    };
    fit();
    void document.fonts?.ready.then(fit).catch(() => {});
    if (typeof ResizeObserver === "undefined") return;
    let lastSize = "";
    observer = new ResizeObserver((entries) => {
      const size = entries.map((e) => `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`).join("|");
      if (size === lastSize) return;
      lastSize = size;
      fit();
    });
    observer.observe(el);
    return () => observer?.disconnect();
  }, [key, on]);
  return ref;
}
