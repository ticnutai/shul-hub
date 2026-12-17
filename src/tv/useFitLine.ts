import { useEffect, useRef } from "react";

import { createBreaker } from "./watchdog";

/**
 * One line of live text - the synagogue's name, the date, this week's
 * parasha - shrunk until it fits across the box it stands in.
 *
 * A free element is a fixed box, and what lands in it is whatever the
 * synagogue is called: "אהל אברהם" or "בית הכנסת אושר של יהודי". Wrapped, a
 * long name ran into the panel below; on one line it is measured and stepped
 * down, to a floor of 45%, below which it is ended with an ellipsis.
 *
 * The same guards as useFitText (which fits a notice's height): the box is
 * observed, not the text; a report of the same size is ignored; and a breaker
 * switches the fitting off for that element if it ever runs at a rate no
 * honest change could need - a wall display cannot afford a loop.
 */
const FLOOR = 0.45;
const STEP = 0.05;

/** The smallest letters a line on the wall is still read at, in percents of the board's height. */
const READABLE = 1.8;

/**
 * How far a line may be made smaller. A share of its own size stopped large
 * letters too early: the evening's date ("ז׳ טבת תשפ״ז · אור לח׳ טבת · יום
 * חמישי") stood at its floor, still easily read, and the day's name was cut
 * off it (אפי קפיטל, 17.12.2026). So large letters go on down to what is
 * still read from afar.
 */
export const lineFloor = (fontSize: number, floor = FLOOR) => Math.min(floor, READABLE / fontSize);

/**
 * `slack`: how many pixels past its box a line may run before it is made
 * smaller. A line that ends with "..." (FitLabel) is cut by the browser at a
 * single pixel, so it allows none.
 */
/** `prop`: the variable it sets - another name where a parent's "--fit" already scales the words (TvLayouts' FitName). */
export function useFitLine<T extends HTMLElement>(key: unknown, slack = 1, floor = FLOOR, prop = "--fit") {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const breaker = createBreaker({ name: "התאמת שורה לרוחב", limit: 40, windowMs: 5_000, onTrip: () => observer.disconnect() });
    let measuring = false;
    const measure = () => {
      el.style.setProperty(prop, "1");
      let scale = 1;
      // Across its box, and down it: a line taller than a low box stood out of it (ivory and sapphire layers, 7.12.2026).
      while (scale > floor && (el.scrollWidth - el.clientWidth > slack || el.scrollHeight - el.clientHeight > 1)) {
        // Finer steps for large letters made much smaller: there one step is a sixth of their size.
        scale = Math.round((scale - (scale > 0.5 ? STEP : STEP / 2.5)) * 100) / 100;
        el.style.setProperty(prop, String(scale));
      }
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
    // An old browser with no ResizeObserver fits once, as the board first stands.
    if (typeof ResizeObserver === "undefined") return;
    let lastSize = "";
    const observer = new ResizeObserver((entries) => {
      const size = entries.map((e) => `${Math.round(e.contentRect.width)}x${Math.round(e.contentRect.height)}`).join("|");
      if (size === lastSize) return;
      lastSize = size;
      fit();
    });
    observer.observe(el.parentElement ?? el);
    return () => observer.disconnect();
  }, [key, slack]);
  return ref;
}
