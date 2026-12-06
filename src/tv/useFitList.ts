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
 * אפי קפיטל, 6.12.2026). So the list is measured: while a row runs past its
 * share, or a name past its width, the whole list is stepped down - every
 * row together, so they stay even - to a floor of 60%.
 *
 * The same guards as useFitText: the box is observed, not the text; a report
 * of the same size is ignored; a breaker stops it if it ever spins.
 */
const FLOOR = 0.6;
const STEP = 0.05;

const spills = (list: HTMLElement) =>
  // The rows together taller than the frame (a row grows to its words, past its share).
  list.scrollHeight - list.clientHeight > 1 ||
  [...list.children].some((row) => {
    const r = row as HTMLElement;
    if (r.scrollHeight - r.clientHeight > 1) return true;
    // A name that does not break and does not end with "..." running past the row.
    return [...r.querySelectorAll<HTMLElement>("span, b, small")].some(
      (s) => s.scrollWidth - s.clientWidth > 1 && getComputedStyle(s).textOverflow !== "ellipsis",
    );
  });

/** `onFloor`: still spilling at the smallest size - fewer rows a page, then (BoundElement). */
export function useFitList<T extends HTMLElement>(key: unknown, on = true, onFloor?: () => void) {
  const floorRef = useRef(onFloor);
  floorRef.current = onFloor;
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el || !on) return;
    let observer: ResizeObserver | undefined;
    const breaker = createBreaker({ name: "התאמת רשימה למסגרת", limit: 40, windowMs: 5_000, onTrip: () => observer?.disconnect() });
    let measuring = false;
    const measure = () => {
      el.style.setProperty("--rows-fit", "1");
      let scale = 1;
      while (scale > FLOOR && spills(el)) {
        scale = Math.round((scale - STEP) * 100) / 100;
        el.style.setProperty("--rows-fit", String(scale));
      }
      if (spills(el)) floorRef.current?.();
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
