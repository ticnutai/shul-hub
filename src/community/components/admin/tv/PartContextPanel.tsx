/**
 * The panel of what was chosen on the board: a container's board, its frame,
 * its shape, its text, a list's "הבא בתור", a decoration, or the main background - each with its
 * own choices only - docked beside the board where there is room for it, else
 * floating in a corner of the screen; dragged by its title anywhere, where it
 * stays next time (a double click on the title puts it back), folded to its
 * title - and shapes dragged from it onto the board as new containers. One rule behind it (containerParts.ts): every
 * container has one board and one frame, drawn or painted; the board takes a
 * colour or a background of the gallery, the frame is replaced, and the shape
 * changes the board and the frame together.
 */
import { Hint } from "@/components/InfoTip";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PART_PANEL_SLOT } from "../adminPath";
import { ArrowDown, ArrowUp, ChevronDown, LayoutGrid, List, ChevronUp, ChevronsDown, ChevronsUp, GripVertical, X } from "lucide-react";
import type { TvConfig } from "@/tv/config";
import { useElementEditing } from "@/tv/elementEditing";
import { colourBoards, colourFrames, containersOf, paintBoards, roleOf, wearFrame } from "@/tv/containerParts";
import { addContainer, addInside, addPictureAlone, containerTree, fitIntoContainer, moveChosenLayer, newContainerParts, type InsideKind } from "@/tv/containers";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { BINDING_LABELS, ELEMENT_NAMES, MAX_ELEMENTS, elementId, setFrameWidth, FRAME_WIDTH_MIN, FRAME_WIDTH_MAX } from "@/tv/elements";
import type { PartShape } from "@/tv/partShapes";
import { BoardBackground } from "./TvEditInspector";
import { wearsPaint } from "@/tv/partPaint";
import { galleryOf } from "@/tv/backgrounds";
import { FRAME_PICTURE_PREFIX, framePictureUrl, framesByKit } from "@/tv/framePictures";
import { PART_SHAPES } from "@/tv/partShapes";
import { setSectionShape } from "@/tv/sectionGeometry";
import type { BoardElement } from "@/tv/elements";
import { BoardElements } from "@/tv/BoardElements";
import { toast } from "sonner";
import { ColorPick } from "./ColorPick";
import { BackgroundTile } from "./LayerEditors";
import { GalleryGrid, GalleryTile } from "./GalleryTile";
import { NextMarkTools } from "./NextMarkTools";
import { LiveListTools, liveParts } from "./LiveListTools";
import { ElementTextTools } from "./ElementTextTools";
import { ShownHere } from "./ContentChoice";
import { readStored, writeStored } from "./editorLayout";
import { marksNext } from "@/tv/nextMark";
import { ImagePick, InsideButtons, SaveToParts, type Picture } from "./ContainerAdd";

type Edit = (key: string, update: (c: TvConfig) => TvConfig) => void;
type Tab = "background" | "board" | "frame" | "shape" | "text" | "content" | "ornament" | "next" | "add";

const TAB_NAMES: Record<Tab, string> = {
  background: "הרקע", board: "הלוח", frame: "המסגרת", shape: "הצורה", text: "טקסט", content: "התוכן", ornament: "העיטור", next: "הבא ומה שעבר", add: "הוספה",
};
/** Where the panel was dragged to, for next time (this browser). */
const PANEL_POS_KEY = "tv-part-panel-pos";
/** Its size, once resized by its handles (this browser, and the gabbai's account - editorPrefs.ts). */
const PANEL_SIZE_KEY = "tv-part-panel-size";
const readSize = (): { w: number; h: number } | null => {
  try {
    const v = JSON.parse(localStorage.getItem(PANEL_SIZE_KEY) ?? "null");
    return v && Number.isFinite(v.w) && Number.isFinite(v.h) ? v : null;
  } catch {
    return null;
  }
};
/** The handles round the panel: its four sides and four corners. */
const HANDLES = [
  ["n", "inset-x-3 top-0 h-1.5 cursor-ns-resize"], ["s", "inset-x-3 bottom-0 h-1.5 cursor-ns-resize"],
  ["e", "inset-y-3 right-0 w-1.5 cursor-ew-resize"], ["w", "inset-y-3 left-0 w-1.5 cursor-ew-resize"],
  ["ne", "right-0 top-0 size-3 cursor-nesw-resize"], ["nw", "left-0 top-0 size-3 cursor-nwse-resize"],
  ["se", "right-0 bottom-0 size-3 cursor-nwse-resize"], ["sw", "left-0 bottom-0 size-3 cursor-nesw-resize"],
] as const;
/** A shape dragged from the panel onto the board: a new container there. */
const DRAG_TYPE = "application/x-shul-container";
const tile = "flex h-14 w-16 flex-col items-center justify-center gap-0.5 rounded-md border text-[10px] leading-tight hover:border-primary/60";

/** A container's name: its own (containers), else its heading's or its board's words. */
function containerName(config: TvConfig, own: BoardElement[]): string {
  const group = own.find((e) => e.group)?.group;
  const named = config.containers.find((c) => c.id === group)?.name;
  if (named) return named;
  const e = own.find((x) => /^(כותרת|מילוי|מסגרת|תוכן) /.test(x.name)) ?? own[0];
  return e ? e.name.replace(/^(כותרת|מילוי|מסגרת|תוכן|תיבה) ?-? ?/, "") || e.name : "החלק";
}

export function PartContextPanel({ config, onEdit }: { config: TvConfig; onEdit: Edit }) {
  const editing = useElementEditing();
  const chosen = (editing?.selected ?? []).filter((id) => config.elements.some((e) => e.id === id));
  const first = config.elements.find((e) => e.id === chosen[0]);
  const [tabFor, setTabFor] = useState<{ key: string; tab: Tab } | null>(null);
  const [folded, setFolded] = useState(false);
  /** The list of every part caught, opened from "נבחר" - to choose one of them alone. */
  const [caughtOpen, setCaughtOpen] = useState(false);
  /** The list's look, kept in this browser: names, or each part drawn small. */
  const [caughtView, setCaughtViewState] = useState<"list" | "pics">(() => {
    try {
      return localStorage.getItem(CAUGHT_VIEW_KEY) === "pics" ? "pics" : "list";
    } catch {
      return "list";
    }
  });
  // Both ways, the gabbai's choice (18.12.2026): opened by itself on every choice on the board, or only from its arrow.
  const [caughtAuto, setCaughtAutoState] = useState(() => readStored(CAUGHT_AUTO_KEY) !== "off");
  const caughtAutoRef = useRef(caughtAuto);
  caughtAutoRef.current = caughtAuto;
  const setCaughtAuto = (on: boolean) => {
    setCaughtAutoState(on);
    writeStored(CAUGHT_AUTO_KEY, on ? "on" : "off");
  };
  const setCaughtView = (v: "list" | "pics") => {
    setCaughtViewState(v);
    try {
      localStorage.setItem(CAUGHT_VIEW_KEY, v);
    } catch {
      /* a private window: for this visit only */
    }
  };
  // Opened by itself on every choice made on the board, when more than one part was caught - not after a choice made in it.
  const caughtCount = useRef(0);
  // A text clicked itself ("שבת שלום") is what was meant: its panel open at once, "מה מוצג כאן" first - not covered by the list.
  const meantText = useRef(false);
  const choseFromList = useRef(false);
  const selectionKey = chosen.join(",");
  useEffect(() => {
    if (!selectionKey) return setCaughtOpen(false);
    if (choseFromList.current) {
      choseFromList.current = false;
      return;
    }
    setCaughtOpen(caughtAutoRef.current && caughtCount.current > 1 && !meantText.current);
  }, [selectionKey]);
  /** Where it was dragged to (the window's corner, in pixels), kept for next time; null - its own place. */
  const [moved, setMoved] = useState<{ x: number; y: number } | null>(() => {
    try {
      const v = JSON.parse(localStorage.getItem(PANEL_POS_KEY) ?? "null");
      return v && Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null;
    } catch {
      return null;
    }
  });
  const keep = (v: { x: number; y: number } | null) => {
    setMoved(v);
    try {
      if (v) localStorage.setItem(PANEL_POS_KEY, JSON.stringify(v));
      else localStorage.removeItem(PANEL_POS_KEY);
    } catch {
      /* private window: it stays where it is for this visit */
    }
    window.dispatchEvent(new Event(PANEL_POS_KEY));
  };
  const [size, setSize] = useState<{ w: number; h: number } | null>(readSize);
  const keepSize = (v: { w: number; h: number } | null) => {
    setSize(v);
    try {
      if (v) localStorage.setItem(PANEL_SIZE_KEY, JSON.stringify(v));
      else localStorage.removeItem(PANEL_SIZE_KEY);
    } catch {
      /* private window */
    }
    window.dispatchEvent(new Event(PANEL_SIZE_KEY));
  };
  // Brought from the gabbai's account (another computer): taken here too.
  useEffect(() => {
    const pos = () => {
      try {
        const v = JSON.parse(localStorage.getItem(PANEL_POS_KEY) ?? "null");
        setMoved(v && Number.isFinite(v.x) && Number.isFinite(v.y) ? v : null);
      } catch {
        /* storage unavailable */
      }
    };
    const sz = () => setSize(readSize());
    window.addEventListener(`${PANEL_POS_KEY}:from-account`, pos);
    window.addEventListener(`${PANEL_SIZE_KEY}:from-account`, sz);
    return () => {
      window.removeEventListener(`${PANEL_POS_KEY}:from-account`, pos);
      window.removeEventListener(`${PANEL_SIZE_KEY}:from-account`, sz);
    };
  }, []);
  /**
   * A handle dragged: wider, narrower, taller, shorter - from any side or
   * corner. Where it stood beside the board or in the page, it comes out to
   * float where it is, and is then sized; both kept for next time.
   */
  const resize = (dir: string) => (e: React.PointerEvent) => {
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    e.stopPropagation();
    const r = el.getBoundingClientRect(), sx = e.clientX, sy = e.clientY;
    let last = { x: r.left, y: r.top, w: r.width, h: r.height };
    const move = (ev: PointerEvent) => {
      const dx = ev.clientX - sx, dy = ev.clientY - sy;
      let { x, y, w, h } = { x: r.left, y: r.top, w: r.width, h: r.height };
      if (dir.includes("e")) w = r.width + dx;
      if (dir.includes("w")) w = r.width - dx;
      if (dir.includes("s")) h = r.height + dy;
      if (dir.includes("n")) h = r.height - dy;
      w = Math.min(Math.max(280, w), window.innerWidth - 8);
      h = Math.min(Math.max(120, h), window.innerHeight - 8);
      // The side dragged moves; the one across from it stays.
      if (dir.includes("w")) x = r.right - w;
      if (dir.includes("n")) y = r.bottom - h;
      x = Math.min(Math.max(0, x), window.innerWidth - w);
      y = Math.min(Math.max(0, y), window.innerHeight - 60);
      last = { x, y, w, h };
      setMoved({ x, y });
      setSize({ w, h });
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      keep({ x: last.x, y: last.y });
      keepSize({ w: last.w, h: last.h });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  /** Kept on the screen: dragged too far, it stops at the edge. */
  const clamp = (x: number, y: number, el: HTMLElement | null) => {
    const w = el?.offsetWidth ?? 420, h = el?.offsetHeight ?? 120;
    return { x: Math.min(Math.max(0, x), Math.max(0, window.innerWidth - w)), y: Math.min(Math.max(0, y), Math.max(0, window.innerHeight - Math.min(h, 60))) };
  };
  const drag = (e: React.PointerEvent<HTMLDivElement>) => {
    if ((e.target as HTMLElement).closest("button, select, input, label")) return;
    const el = ref.current;
    if (!el) return;
    e.preventDefault();
    const box = el.getBoundingClientRect(), dx = e.clientX - box.left, dy = e.clientY - box.top;
    let last = { x: box.left, y: box.top };
    const move = (ev: PointerEvent) => {
      last = clamp(ev.clientX - dx, ev.clientY - dy, el);
      setMoved(last);
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      keep(last);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  const ref = useRef<HTMLDivElement>(null);
  /** Beside the board when there is room for it (the board's own height), else a strip at its foot. */
  const [place, setPlace] = useState<{ top: number; height: number; width: number; left: boolean } | null>(null);
  const shown = Boolean(editing && first);
  useLayoutEffect(() => {
    const host = document.querySelector<HTMLElement>("[data-board-preview]");
    if (!shown || !host) return;
    const measure = () => {
      const frame = host.querySelector(".tv-frame");
      if (!frame) return setPlace(null);
      const h = host.getBoundingClientRect(), f = frame.getBoundingClientRect();
      const left = f.left - h.left, right = h.right - f.right, room = Math.max(left, right) - 12;
      setPlace(room >= 260 ? { top: f.top - h.top, height: f.height, width: Math.min(room, 440), left: left >= right } : null);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(host);
    return () => watch.disconnect();
  }, [shown]);
  // A shape dropped on the board: a new container where it fell.
  const configRef = useRef(config);
  configRef.current = config;
  useLayoutEffect(() => {
    const host = document.querySelector<HTMLElement>("[data-board-preview]");
    if (!shown || !host) return;
    const over = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes(DRAG_TYPE)) e.preventDefault();
    };
    const drop = (e: DragEvent) => {
      const shape = e.dataTransfer?.getData(DRAG_TYPE);
      const root = host.querySelector(".tv-frame .tv-root") ?? host.querySelector(".tv-frame");
      if (!shape || !root) return;
      e.preventDefault();
      const r = root.getBoundingClientRect();
      const x = ((e.clientX - r.left) / r.width) * 100, y = ((e.clientY - r.top) / r.height) * 100;
      newContainer(shape as PartShape, { x: Math.min(70, Math.max(0, x - 15)), y: Math.min(56, Math.max(0, y - 22)), width: 30, height: 44 });
    };
    host.addEventListener("dragover", over);
    host.addEventListener("drop", drop);
    return () => {
      host.removeEventListener("dragover", over);
      host.removeEventListener("drop", drop);
    };
  });
  /** Room for this many more parts on the board, else said so. */
  const room = (n: number) => {
    const have = configRef.current.elements.length;
    if (have + n <= MAX_ELEMENTS) return true;
    toast.error(`בלוח יש כבר ${have} חלקים - עד ${MAX_ELEMENTS}.`);
    return false;
  };
  /** A new container - in the middle, or where a shape was dropped; with a picture of one's own if given - chosen at once. */
  const newContainer = (shape: PartShape, at?: { x: number; y: number; width: number; height: number }, image?: Picture) => {
    if (!room(3)) return;
    const made = newContainerParts(at ?? { x: 35, y: 28, width: 30, height: 44 }, shape, image);
    onEdit(`ctx:container-new:${made.container.id}`, (c) => ({ ...c, ...addContainer(c, made) }));
    editing?.select(made.parts.map((e) => e.id));
    toast(image ? "נוסף קונטיינר עם התמונה, והוא בחור: גררו אותו למקום, ובלשונית \"הוספה\" מוסיפים לתוכו טקסט, תיבה ועוד." : "נוסף קונטיינר, והוא בחור: אפשר לגרור אותו, ולשנות לו לוח, מסגרת, צורה וטקסט.");
  };
  /** A picture alone on the board, no board or frame round it. */
  const pictureAlone = (image: Picture) => {
    if (!room(1)) return;
    const id = elementId();
    onEdit(`ctx:picture-alone:${id}`, (c) => ({ ...c, ...addPictureAlone(c, id, image) }));
    editing?.select([id]);
    toast(`"${image.name}" נוספה לבד - גררו אותה למקום, ושנו גודל בידיות.`);
  };
  // Texts alone: the panel too, its "טקסט" first - the one place of a text's letters (the bar under the board is gone).
  const onlyTexts = chosen.length > 0 && chosen.every((id) => config.elements.find((e) => e.id === id)?.kind === "text");
  if (!editing || !first) return <div ref={ref} hidden />;
  const role = roleOf(first);
  const containers = role === "backdrop" ? [] : containersOf(config.elements, chosen);
  const own = config.elements.filter((e) => containers[0]?.ids.includes(e.id));
  // Every part caught: those chosen, and the parts of the containers they stand in - topmost first, as seen.
  const caughtIds = new Set([...chosen, ...containers.flatMap((c) => c.ids)]);
  const caught = config.elements.filter((e) => caughtIds.has(e.id)).reverse();
  caughtCount.current = caught.length;
  meantText.current = chosen.length === 1 && first.kind === "text";
  const key = chosen.join(",");
  const many = containers.length > 1;
  const board = containers[0]?.board ?? null;
  const frame = containers[0]?.frame ?? null;
  const decor = role === "ornament" || role === "picture";
  // The container's list with times (prayers, lessons, the day's times): its "הבא בתור" here too, not only in the text bar below.
  const lists = config.elements.filter((e) => (own.some((o) => o.id === e.id) || chosen.includes(e.id)) && e.kind === "text" && marksNext(e.binding) && !e.locked);
  // Only what applies: the main background its background (and its frame there); a decoration on its own its look; a container its board, frame, shape and text.
  // The texts its "טקסט" edits: those chosen, else the container's own (its heading and its content).
  const texts = config.elements.filter((e) => e.kind === "text" && !e.locked && (chosen.includes(e.id) || (!onlyTexts && own.some((o) => o.id === e.id))));
  const textTab: Tab[] = texts.length ? ["text"] : [];
  // A live list or paragraph chosen (or in the container chosen): its content - rows, turns, seconds, the times shown, where its words come from.
  const live = liveParts(config.elements.filter((e) => chosen.includes(e.id) || (!onlyTexts && own.some((o) => o.id === e.id))));
  // What is shown here ("מה מוצג כאן"): the text chosen; else the container's live content, or its words written by hand
  // ("שבת שלום", "ברוכים הבאים") - each its own line, to make live and back.
  const pool = chosen.length === 1 && first.kind === "text"
    ? [first]
    : config.elements.filter((e) => (chosen.includes(e.id) || own.some((o) => o.id === e.id)) && e.kind === "text" && !e.hidden);
  const poolLive = pool.filter((e) => e.binding);
  // A heading above live content ("זמני תפילות") is its title, not words to make live; words under it ("ברוכים הבאים") are.
  const top = poolLive.length ? Math.min(...poolLive.map((e) => e.y)) : -Infinity;
  const shownParts = pool.filter((e) => e.binding || (e.text.trim() && e.y + e.height / 2 > top)).filter((e) => !e.locked).sort((a, b) => a.y - b.y).slice(0, 4);
  const LINES = ["בשורה העליונה", "בשורה השנייה", "בשורה השלישית", "בשורה הרביעית"];
  const lineOf = (i: number) => (shownParts.length < 2 ? undefined : i === shownParts.length - 1 ? "בשורה התחתונה" : LINES[i]);
  const contentTab: Tab[] = live.length || shownParts.length ? ["content"] : [];
  const nextTab: Tab[] = lists.length ? ["next"] : [];
  const tabs: Tab[] =
    role === "backdrop"
      ? ["background", "add"]
      : onlyTexts
        ? [...contentTab, ...textTab, ...nextTab, ...(board || frame ? (["board", "frame", "shape"] as Tab[]) : []), "add"]
        : decor && !board && !frame
          ? ["ornament", "add"]
          : ["board", "frame", "shape", ...contentTab, ...textTab, ...(decor ? (["ornament"] as Tab[]) : []), ...nextTab, "add"];
  // A live list clicked opens on its content (the rows and the turns); any other text on its letters.
  const liveChosen = chosen.length > 0 && chosen.every((id) => live.some((e) => e.id === id) || shownParts.some((e) => e.binding && e.id === id));
  // Words clicked on the board open on what they show: there they are made live content, or written again.
  const natural: Tab = role === "backdrop" ? "background" : liveChosen ? "content" : onlyTexts || (role === "text" && texts.length) ? tabs.includes("text") ? "text" : tabs[0] : role === "frame" ? "frame" : decor ? "ornament" : tabs[0];
  const tab: Tab = tabFor?.key === key && tabs.includes(tabFor.tab) ? tabFor.tab : natural;
  const title = role === "backdrop" ? "הרקע הראשי" : many ? `${containers.length} קונטיינרים` : decor && !board && !frame ? first.name : containerName(config, own);
  /** The painted decorations of the main container: pieces of the kit's picture that are no container's board or frame. */
  const paintedDecor = role === "backdrop"
    ? config.elements.filter((e) => e.kind === "image" && (e.crop || e.sourceMask) && roleOf(e) === "ornament" && !containersOf(config.elements, [e.id]).some((c) => c.board || c.frame))
    : [];
  const decorHidden = paintedDecor.length > 0 && paintedDecor.every((e) => e.hidden);
  const ornaments = config.elements.filter((e) => chosen.includes(e.id) && (roleOf(e) === "ornament" || roleOf(e) === "picture"));
  // A picture of one's own chosen alone: put into a container, where it fills it and goes with it as live content does.
  const picture = chosen.length === 1 && first.kind === "image" && roleOf(first) === "picture" ? first : null;
  const allContainers = picture ? containerTree(config.elements, config.containers ?? []).containers : [];
  const pictureIn = allContainers.find((c) => c.parts.includes(picture?.id ?? "") && c.parts.length > 1) ?? null;
  const intoTargets = allContainers.filter((c) => c.parts.some((id) => id !== picture?.id));
  /** Into a container: the picture its content now - its words hidden under it, to be shown again here. A fitting again leaves them as they are. */
  const putInto = (containerId: string) => {
    if (!picture) return;
    const again = pictureIn?.id === containerId;
    // What the container showed - its words and its decorations, not its board and its frame - hidden under the picture.
    const before = intoTargets.find((c) => c.id === containerId)?.parts ?? [];
    const shown = (e: BoardElement) => before.includes(e.id) && e.id !== picture.id && !["board", "frame", "backdrop"].includes(roleOf(e));
    onEdit(`ctx:into-container:${picture.id}:${containerId}`, (c) => {
      const fitted = { ...c, ...fitIntoContainer(c, picture.id, containerId) };
      return again ? fitted : { ...fitted, elements: fitted.elements.map((e) => (shown(e) ? { ...e, hidden: true } : e)) };
    });
    editing?.select([picture.id]);
    const name = intoTargets.find((c) => c.id === containerId)?.name ?? "הקונטיינר";
    if (!again) toast.success(`התמונה היא עכשיו התוכן של „${name}”: ממלאת אותו, וזזה וגדלה יחד איתו. מה שהיה בו (כתוב וקישוטים) הוסתר - אפשר להחזיר אותו כאן.`);
  };
  const pictureWords = pictureIn ? config.elements.filter((e) => pictureIn.parts.includes(e.id) && e.id !== picture?.id && !["board", "frame", "backdrop"].includes(roleOf(e))) : [];
  const wordsHidden = pictureWords.length > 0 && pictureWords.every((e) => e.hidden);
  // One container chosen: what is added in "הוספה" goes inside it.
  const tree = role === "backdrop" || many ? null : containerTree(config.elements, config.containers ?? []);
  const inside = tree?.containers.find((c) => c.parts.includes(first.id)) ?? null;
  const insideFrame = Boolean(inside && config.elements.some((e) => inside.parts.includes(e.id) && roleOf(e) === "frame"));
  const putInside = (kind: InsideKind, more?: Partial<BoardElement>) => {
    if (!inside || !room(1)) return;
    const id = elementId();
    onEdit(`ctx:inside:${inside.id}:${id}`, (c) => ({ ...c, ...addInside(c, inside.id, id, kind, more) }));
    editing?.select([id]);
  };
  // "שמירה בחלקים שלי": the whole of the containers chosen (with the containers inside them), else what was chosen - a picture alone, a text.
  const keepIds = role === "backdrop" ? [] : containers.length ? [...new Set(containers.flatMap((c) => c.ids))] : chosen;
  const keepEls = config.elements.filter((e) => keepIds.includes(e.id));
  const editEls = (k: string, f: (all: BoardElement[]) => BoardElement[]) => onEdit(`ctx:${k}:${key}`, (c) => ({ ...c, elements: f(c.elements) }));

  // Beside the board when there is room; where it was dragged to; else in its own place under the board, in the page -
  // pushing what is under it down rather than covering it (the text bar, the buttons under the board).
  const docked = place && !moved;
  const inPage = !docked && !moved ? document.getElementById(PART_PANEL_SLOT) : null;
  const panel = (
    <div
      ref={ref}
      className={`flex flex-col rounded-lg border bg-card text-sm ${docked ? "absolute z-50 shadow-xl" : inPage ? "relative mt-2 shadow-sm" : "fixed z-50 max-h-[45vh] w-[min(440px,calc(100vw-32px))] shadow-xl"}`}
      style={docked ? { top: place.top, height: folded ? undefined : place.height, width: place.width, ...(place.left ? { left: 6 } : { right: 6 }) } : inPage ? undefined : { left: moved!.x, top: moved!.y, ...(size ? { width: size.w, height: folded ? undefined : size.h, maxHeight: "none" } : {}) }}
      dir="rtl"
      data-testid="part-context-panel"
      data-place={docked ? "side" : inPage ? "page" : "float"}
    >
      {/* Its handles, on the frame and not in what scrolls: wider, narrower, taller, shorter, from any side. */}
      {!folded && HANDLES.map(([dir, at]) => (
        <span key={dir} aria-hidden data-resize-panel={dir} onPointerDown={resize(dir)} className={`absolute z-10 touch-none ${at}`} title="גרירה משנה את גודל החלון" />
      ))}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
      <div className="mb-2 flex cursor-move flex-wrap items-center gap-1.5 select-none" onPointerDown={drag} onDoubleClick={() => { keep(null); keepSize(null); }}
        title="גרירה מזיזה את החלון; לחיצה כפולה מחזירה אותו למקומו" data-testid="part-context-handle">
        <GripVertical className="size-4 text-muted-foreground" aria-hidden />
        {/* "נבחר": a button - the parts caught (those chosen and their container's), one chosen alone from them. */}
        {/* A small window beside the button, over the page (never cut off by the panel's edge): the parts, one chosen alone. */}
        <Popover open={caughtOpen} onOpenChange={setCaughtOpen}>
          <PopoverTrigger asChild>
            <button type="button" className="inline-flex items-center gap-1 rounded-md px-1 font-semibold hover:bg-muted" aria-expanded={caughtOpen}
              aria-label={`נבחר: ${title} - רשימת החלקים שנתפסו`} title="כל החלקים שנתפסו - בוחרים אחד מהם" data-testid="ctx-caught-toggle"
              onPointerDown={(ev) => ev.stopPropagation()}>
              נבחר: {title} <ChevronDown className={`size-3.5 transition ${caughtOpen ? "rotate-180" : ""}`} aria-hidden />
            </button>
          </PopoverTrigger>
          <PopoverContent dir="rtl" align="start" sideOffset={4} collisionPadding={8} className={`z-[80] p-1 ${caughtView === "pics" ? "w-[26rem]" : "w-52"}`}
            // Opened by itself: the keys stay with the board (arrows move the part), not taken by the list.
            onOpenAutoFocus={(ev) => ev.preventDefault()}
            role="listbox" aria-label="החלקים שנתפסו" data-testid="ctx-caught-list">
            {/* Two ways to see them: names in a list, or each drawn small - a heading as a heading, the times as the times. */}
            <div className="mb-1 flex items-center justify-end gap-0.5 border-b pb-1" role="radiogroup" aria-label="תצוגת החלקים">
              {([["list", List, "רשימה"], ["pics", LayoutGrid, "תמונות קטנות"]] as const).map(([id, Icon, label]) => (
                <button key={id} type="button" role="radio" aria-checked={caughtView === id} aria-label={label} title={label}
                  onClick={() => setCaughtView(id)}
                  className={`inline-flex size-6 items-center justify-center rounded ${caughtView === id ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:text-foreground"}`}>
                  <Icon className="size-3.5" aria-hidden />
                </button>
              ))}
            </div>
            <label className="mb-1 flex cursor-pointer items-center gap-1.5 border-b pb-1 text-[11px] text-muted-foreground" data-testid="ctx-caught-auto"
              title="כשמסומן: הרשימה נפתחת לבד בכל לחיצה על מסגרת בלוח. כשלא מסומן: נפתחת רק בלחיצה על החץ שליד נבחר">
              <input type="checkbox" checked={caughtAuto} onChange={(ev) => setCaughtAuto(ev.target.checked)} className="size-3.5" />
              לפתוח לבד בכל בחירה בלוח
            </label>
            <div className={`max-h-72 overflow-y-auto text-xs ${caughtView === "pics" ? "grid grid-cols-2 gap-1.5" : "flex flex-col"}`}>
              {caught.map((e) => {
                const on = chosen.length === 1 && chosen[0] === e.id;
                const pick = () => { choseFromList.current = true; editing.select([e.id]); setCaughtOpen(false); };
                const kind = `${e.binding ? BINDING_LABELS[e.binding] : ELEMENT_NAMES[e.kind]}${e.hidden ? " (מוסתר)" : ""}`;
                return caughtView === "pics" ? (
                  <button key={e.id} type="button" role="option" aria-selected={on} aria-label={e.name} title={`${e.name} - ${kind}`} onClick={pick}
                    className={`overflow-hidden rounded-md border text-start hover:border-primary ${on ? "border-primary ring-1 ring-primary" : ""} ${e.hidden ? "opacity-60" : ""}`}>
                    <PartThumb element={e} />
                    <span className="block truncate px-1 py-0.5 text-[10px]">{e.name}</span>
                  </button>
                ) : (
                  <button key={e.id} type="button" role="option" aria-selected={on} title={`${e.name} - ${kind}`} onClick={pick}
                    className={`truncate rounded px-2 py-1.5 text-start hover:bg-muted ${on ? "bg-primary/10 font-semibold" : ""} ${e.hidden ? "text-muted-foreground" : ""}`}>
                    {e.name}
                  </button>
                );
              })}
            </div>
          </PopoverContent>
        </Popover>
        <span className="text-muted-foreground">←</span>
        {tabs.map((t) => (
          <button key={t} type="button" role="tab" aria-selected={tab === t}
            className={`h-7 rounded-md border px-2 text-xs ${tab === t ? "border-primary bg-primary/10 font-semibold" : "hover:border-primary/50"}`}
            onClick={() => { setTabFor({ key, tab: t }); setFolded(false); }}>
            {t === "ornament" && picture ? "התמונה" : TAB_NAMES[t]}
          </button>
        ))}
        <span className="ms-auto flex flex-wrap items-center justify-end gap-1">
          {/* The layers: what is chosen, over or under its neighbours - a whole container, or one part inside its container. */}
          {role !== "backdrop" && (
            <span className="inline-flex items-center rounded-md border" role="group" aria-label="סדר השכבות" data-testid="ctx-layers">
              {([["up", true, ChevronsUp, "לראש השכבות - מעל כולם"], ["up", false, ArrowUp, "שכבה למעלה - מעל השכן"], ["down", false, ArrowDown, "שכבה למטה - מתחת לשכן"], ["down", true, ChevronsDown, "לתחתית השכבות - מתחת לכולם"]] as const).map(([dir, end, Icon, label]) => (
                <button key={label} type="button" aria-label={label} title={label} className="rounded p-1 hover:bg-muted"
                  onClick={() => onEdit(`ctx:layer:${dir}:${end}:${key}`, (c) => ({ ...c, ...moveChosenLayer(c, chosen, dir, end) }))}>
                  <Icon className="size-4" aria-hidden />
                </button>
              ))}
            </span>
          )}
          {keepEls.length > 0 && <SaveToParts key={keepIds.join(",")} config={config} onEdit={onEdit} elements={keepEls} name={title} compact />}
          <button type="button" aria-label={folded ? "פתיחת החלון" : "מזעור החלון"} className="rounded p-1 hover:bg-muted" onClick={() => setFolded((f) => !f)}>
            {folded ? <ChevronUp className="size-4" aria-hidden /> : <ChevronDown className="size-4" aria-hidden />}
          </button>
          <button type="button" aria-label="סגירת החלון" className="rounded p-1 hover:bg-muted" onClick={() => editing.select([])}>
            <X className="size-4" aria-hidden />
          </button>
        </span>
      </div>
      {!folded && <>

      {tab === "background" && (
        <div data-testid="ctx-background">
          {/* The board's own background and frame: the one editor of them, the same as a click on the board opens. */}
          <BoardBackground config={config} onEdit={onEdit} />
          {/* A kit painted from one picture covers the board in decorations (curtains, columns, arches): the main container's, hidden together to see its background. */}
          {paintedDecor.length > 0 && (
            <div className="mt-2 flex flex-wrap items-center gap-2 rounded-md bg-muted/50 px-2 py-1 text-[11px]" data-testid="painted-decor">
              בערכה {paintedDecor.length} עיטורים מצוירים (וילונות, עמודים, קשתות) שמכסים את רוב הרקע.
              <button type="button" className="h-6 rounded border bg-background px-2 hover:border-primary/50"
                onClick={() => editEls("decor-toggle", (all) => all.map((e) => (paintedDecor.some((d) => d.id === e.id) ? { ...e, hidden: !decorHidden } : e)))}>
                {decorHidden ? "החזרת העיטורים המצוירים" : "הסתרת העיטורים המצוירים"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* "מה מוצג כאן" first, on the tab a text clicked opens on ("טקסט") and on its content alike. */}
      {(tab === "content" || (tab === "text" && chosen.length <= shownParts.length + 1)) && shownParts.length > 0 && (
        <div className="mb-2 space-y-2">
          {shownParts.map((part, i) => (
            <ShownHere key={part.id} elements={config.elements} part={part} line={lineOf(i)}
              onCommit={(next, what) => onEdit(`ctx:${what}:${part.id}`, (c) => ({ ...c, elements: next }))} />
          ))}
        </div>
      )}
      {tab === "text" && (
        <div data-testid="preview-text-tools">
          <ElementTextTools elements={config.elements} ids={texts.map((e) => e.id)} withNextMark={false}
            onPatch={(ids, p, what) => onEdit(`element-text:${ids.join(",")}:${what}`, (c) => ({ ...c, elements: c.elements.map((e) => (ids.includes(e.id) && !e.locked ? { ...e, ...p } : e)) }))} />
          <Hint>לחיצה כפולה על טקסט בלוח - כותבים בו ישירות. Enter לסיום, Esc לביטול.</Hint>
        </div>
      )}

      {tab === "content" && live.length > 0 && (
        <LiveListTools parts={live} config={config}
          onPatch={(id, p, what) => onEdit(`ctx:content:${what}:${id}`, (c) => ({ ...c, elements: c.elements.map((e) => (e.id === id && !e.locked ? { ...e, ...p } : e)) }))} />
      )}

      {tab === "next" && (
        <div data-testid="ctx-next">
          <NextMarkTools elements={config.elements} texts={lists}
            onPatch={(ids, p, what) => onEdit(`ctx:${what}:${ids.join(",")}`, (c) => ({ ...c, elements: c.elements.map((e) => (ids.includes(e.id) && !e.locked ? { ...e, ...p } : e)) }))} />
        </div>
      )}

      {tab === "ornament" && picture && intoTargets.length > 0 && (
        <div className="mb-2 space-y-1 rounded-md border border-primary/30 bg-primary/5 p-2 text-xs" data-testid="ctx-into-container">
          <div className="flex flex-wrap items-center gap-2">
            <label className="flex items-center gap-1.5 font-medium">
              {pictureIn ? "בתוך:" : "הכנסה לקונטיינר:"}
              <select aria-label="הכנסה לקונטיינר" className="h-7 max-w-48 rounded border bg-background px-1" value={pictureIn?.id ?? ""}
                onChange={(e) => e.target.value && putInto(e.target.value)}>
                {!pictureIn && <option value="">בחירת קונטיינר…</option>}
                {intoTargets.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </label>
            {pictureIn && (
              <button type="button" className="h-7 rounded-md border bg-background px-2 hover:border-primary/50" onClick={() => putInto(pictureIn.id)}
                title="התמונה ממלאת שוב את הקונטיינר - אחרי שהוא הוזז, הוגדל או קיבל צורה אחרת">
                התאמה מחדש לקונטיינר
              </button>
            )}
            {pictureWords.length > 0 && (
              <button type="button" className="h-7 rounded-md border bg-background px-2 hover:border-primary/50"
                onClick={() => editEls("picture-words", (all) => all.map((e) => (pictureWords.some((w) => w.id === e.id) ? { ...e, hidden: !wordsHidden } : e)))}>
                {wordsHidden ? "הצגת מה שהיה בקונטיינר" : "הסתרת מה שהיה בקונטיינר"}
              </button>
            )}
          </div>
          <Hint>התמונה נעשית התוכן של הקונטיינר: ממלאת אותו בצורה שלו, וזזה וגדלה יחד איתו - כמו תוכן חי. מה שהיה בו (כתוב וקישוטים) מוסתר, ואפשר להחזיר אותו.</Hint>
        </div>
      )}

      {tab === "ornament" && (
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="ctx-ornament">
          {ornaments.some((e) => e.kind === "ornament" || e.kind === "column") && (
            <label className="flex items-center gap-1.5">
              צבע העיטור
              <ColorPick label="צבע העיטור" className="h-7 w-9" value={/^#[\da-f]{6}$/i.test(ornaments[0]?.color ?? "") ? ornaments[0].color : "#c9a24a"}
                onChange={(v) => editEls("ornament-colour", (all) => all.map((e) => (ornaments.some((o) => o.id === e.id) && (e.kind === "ornament" || e.kind === "column") ? { ...e, color: v } : e)))} />
            </label>
          )}
          <button type="button" className="h-7 rounded-md border px-2 hover:border-primary/50"
            onClick={() => editEls("ornament-hide", (all) => all.map((e) => (ornaments.some((o) => o.id === e.id) ? { ...e, hidden: !e.hidden } : e)))}>
            {ornaments.every((e) => e.hidden) ? (picture ? "הצגת התמונה" : "הצגת העיטור") : (picture ? "הסתרת התמונה" : "הסתרת העיטור")}
          </button>
          <span className="text-muted-foreground">עיטורים חדשים מוסיפים ב"חלקים" ← "הוספת עיטור".</span>
        </div>
      )}

      {tab === "add" && (
        <div className="space-y-2.5" data-testid="ctx-add">
          {inside && (
            <div className="space-y-1 rounded-md border border-primary/30 bg-primary/5 p-2" data-testid="ctx-add-inside">
              <p className="text-xs font-medium">להוסיף לתוך „{inside.name}”</p>
              <InsideButtons name={inside.name} hasFrame={insideFrame} onAdd={putInside} />
            </div>
          )}
          <div className="space-y-1">
            <p className="text-xs font-medium">קונטיינר חדש</p>
            <Hint>גוררים צורה אל הלוח - ונוצר שם קונטיינר שלם (לוח, מסגרת וכותרת) בצורה הזאת. לחיצה מוסיפה אותו באמצע.</Hint>
            <div className="flex flex-wrap gap-1.5">
              {PART_SHAPES.map((s) => (
                <button key={s.id} type="button" draggable aria-label={`קונטיינר חדש: ${s.name}`} title={`גרירה ללוח: קונטיינר ב${s.name}`}
                  className={`${tile} cursor-grab`}
                  onDragStart={(e) => { e.dataTransfer.setData(DRAG_TYPE, s.id); e.dataTransfer.effectAllowed = "copy"; }}
                  onClick={() => newContainer(s.id)}>
                  <svg viewBox="0 0 100 100" className="h-7 w-9" aria-hidden><path d={s.path} fill="currentColor" fillOpacity=".15" stroke="currentColor" strokeWidth="5" /></svg>
                  {s.name}
                </button>
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs" data-testid="ctx-add-picture">
            <span className="flex flex-wrap items-center gap-1" title="לוח, התמונה ומסגרת - קונטיינר שלם, ואפשר להוסיף לתוכו טקסט ותיבות">
              <ImagePick label="קונטיינר עם תמונה" what="קונטיינר חדש" onPick={(p) => newContainer("rounded", undefined, p)} />
            </span>
            <span className="flex flex-wrap items-center gap-1" title="התמונה לבד, בלי לוח ובלי מסגרת">
              <ImagePick label="תמונה לבד" what="תמונה לבד" onPick={pictureAlone} />
            </span>
          </div>
          <Hint>כל תמונה שמעלים נשמרת ב"התמונות שלי". כדי לשמור קונטיינר שלם או תמונה - בוחרים אותם ולוחצים "שמירה בחלקים שלי" למעלה.</Hint>
        </div>
      )}

      {tab === "board" && (
        <div className="space-y-2" data-testid="ctx-board">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <label className="flex items-center gap-1.5">
              צבע הלוח
              <ColorPick label="צבע הלוח" className="h-7 w-9" value={board && /^#[\da-f]{6}$/i.test(board.fill) ? board.fill : "#fff5dc"}
                onChange={(v) => editEls("board-colour", (all) => colourBoards(all, chosen, v))} />
            </label>
            <button type="button" className="h-7 rounded-md border px-2 hover:border-primary/50" onClick={() => editEls("board-plain", (all) => paintBoards(all, chosen, null))}>
              בלי רקע מהגלריה
            </button>
          </div>
          {/* The gallery's own tiles, in the size chosen for every gallery. */}
          <div className="max-h-56 overflow-y-auto p-0.5">
            <GalleryGrid testId="ctx-board-gallery" compact>
              {galleryOf(config).map((b) => (
                <GalleryTile key={b.id} compact name={b.name} on={Boolean(board && wearsPaint(board, b))}
                  onPick={() => editEls("board-paint", (all) => paintBoards(all, chosen, b))} preview={<BackgroundTile b={b} />} />
              ))}
            </GalleryGrid>
          </div>
        </div>
      )}

      {tab === "frame" && (
        <div className="space-y-2" data-testid="ctx-frame">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span>{frame ? "החלפת המסגרת - היא נשארת בצורה של הקונטיינר" : "לקונטיינר אין מסגרת - בחירה מוסיפה אחת סביב הלוח שלו"}</span>
            <label className="flex items-center gap-1.5">
              צבע הקו
              <ColorPick label="צבע קו המסגרת" className="h-7 w-9" value={frame && /^#[\da-f]{6}$/i.test(frame.color) ? frame.color : "#c9a24a"}
                onChange={(v) => editEls("frame-colour", (all) => colourFrames(all, chosen, v))} />
            </label>
            {frame && (
              <button type="button" className="h-7 rounded-md border px-2 hover:border-primary/50"
                onClick={() => editEls("frame-off", (all) => all.map((e) => (e.id === frame.id ? { ...e, hidden: true } : e)))}>
                הסתרת המסגרת
              </button>
            )}
          </div>
          {frame && frame.kind === "frame" && (() => {
            const ids = containers.map((c) => c.frame?.id).filter((id): id is string => Boolean(id));
            const w = frame.frameWidth ?? 1;
            const set = (v: number) => editEls("frame-width", (all) => setFrameWidth(all, ids, v));
            return (
              <div className="space-y-1.5 rounded-md border p-2 text-xs" data-testid="ctx-frame-width">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold">עובי המסגרת{ids.length > 1 ? ` · ${ids.length} מסגרות` : ""}</span>
                  <label className="flex items-center gap-1">
                    <input type="number" aria-label="עובי באחוזים" className="h-7 w-16 rounded-md border bg-background px-1 text-center"
                      min={FRAME_WIDTH_MIN * 100} max={FRAME_WIDTH_MAX * 100} step={5} value={Math.round(w * 100)}
                      onChange={(ev) => ev.target.value !== "" && set(Number(ev.target.value) / 100)} />%
                  </label>
                </div>
                <input type="range" aria-label="עובי המסגרת" className="w-full accent-primary" min={FRAME_WIDTH_MIN} max={FRAME_WIDTH_MAX} step={0.05}
                  value={w} onChange={(ev) => set(Number(ev.target.value))} />
                <div className="flex flex-wrap gap-1">
                  {([["דק", 0.5], ["רגיל", 1], ["עבה", 1.6], ["עבה מאוד", 2.5]] as const).map(([name, v]) => (
                    <button key={name} type="button" onClick={() => set(v)}
                      className={`h-8 min-w-14 rounded-md border px-2 hover:border-primary/50 ${Math.abs(w - v) < 0.01 ? "border-primary bg-primary/10" : ""}`}>{name}</button>
                  ))}
                  <button type="button" aria-label="דק יותר" className="h-8 w-8 rounded-md border" onClick={() => set(w - 0.1)}>−</button>
                  <button type="button" aria-label="עבה יותר" className="h-8 w-8 rounded-md border" onClick={() => set(w + 0.1)}>+</button>
                </div>
              </div>
            );
          })()}
          <div className="max-h-72 space-y-2 overflow-y-auto p-0.5" data-testid="ctx-frame-gallery">
            <GalleryGrid compact>
              <GalleryTile compact name="קו מצויר" on={Boolean(frame && frame.kind === "frame" && !frame.image)}
                onPick={() => editEls("frame-line", (all) => wearFrame(all, chosen, null).elements)}
                preview={<span className="absolute inset-[18%] rounded-sm border-2 border-[#c9a24a]" />} />
            </GalleryGrid>
            {framesByKit().map((kit) => (
              <div key={kit.name} className="space-y-1" data-testid="frame-kit">
                <div className="text-xs font-semibold text-muted-foreground">{kit.name}</div>
                <GalleryGrid compact>
                  {kit.frames.map((f) => {
                    const ref = FRAME_PICTURE_PREFIX + f.id;
                    return (
                      <GalleryTile key={f.id} compact name={f.name} on={frame?.image === ref}
                        onPick={() => editEls("frame-picture", (all) => wearFrame(all, chosen, ref).elements)}
                        preview={<span className="absolute inset-[12%]" style={{ border: "7px solid transparent", borderImage: `url("${framePictureUrl(ref)}") ${f.slice}% / 7px stretch` }} />} />
                    );
                  })}
                </GalleryGrid>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === "shape" && (
        <div className="space-y-1" data-testid="ctx-shape">
          <Hint>הצורה של הקונטיינר כולו: הלוח, המסגרת והטקסט משתנים יחד.</Hint>
          <div className="flex flex-wrap gap-1.5">
            {PART_SHAPES.map((s) => (
              <button key={s.id} type="button" aria-label={`צורה: ${s.name}`} title={s.name}
                className={`${tile} ${(board?.shape ?? (frame?.kind === "frame" ? frame.shape : undefined)) === s.id ? "ring-2 ring-primary" : ""}`}
                onClick={() => editEls("shape", (all) => containers.reduce((acc, c) => setSectionShape(acc, (c.board ?? c.frame ?? { id: c.ids[0] }).id, s.id), all))}>
                <svg viewBox="0 0 100 100" className="h-7 w-9" aria-hidden><path d={s.path} fill="currentColor" fillOpacity=".15" stroke="currentColor" strokeWidth="5" /></svg>
                {s.name}
              </button>
            ))}
          </div>
        </div>
      )}
      </>}
      </div>
    </div>
  );
  return inPage ? createPortal(panel, inPage) : panel;
}

const CAUGHT_VIEW_KEY = "tv-caught-view";
/** Whether the list opens by itself on a choice made on the board ("on", the default), or only from "נבחר" ("off") - the gabbai's account. */
const CAUGHT_AUTO_KEY = "tv-caught-auto";

/**
 * One part small, as it is on the board right now - its real words and times,
 * not a sample: a copy of the part as the preview draws it, shrunk to fit its
 * tile. Where the preview does not show it (another page), the board's own
 * drawing of it alone.
 */
function PartThumb({ element: e }: { element: BoardElement }) {
  const tile = useRef<HTMLSpanElement>(null);
  // Where the copy goes: a place of its own, with nothing of React's in it.
  const host = useRef<HTMLSpanElement>(null);
  const [copied, setCopied] = useState(false);
  useLayoutEffect(() => {
    const box = tile.current;
    const node = document.querySelector<HTMLElement>(`[data-board-preview] [data-element-id="${CSS.escape(e.id)}"]`);
    const surface = node?.parentElement;
    if (!box || !node || !surface) return setCopied(false);
    const sw = surface.clientWidth, sh = surface.clientHeight;
    const r = node.getBoundingClientRect(), sr = surface.getBoundingClientRect();
    if (!sw || !sh || !r.width || !r.height) return setCopied(false);
    // The part's own place on the board, in the board's pixels (the preview may itself be scaled).
    const fx = sw / sr.width, fy = sh / sr.height;
    const x = (r.left - sr.left) * fx, y = (r.top - sr.top) * fy, w = r.width * fx, h = r.height * fy;
    const tw = box.clientWidth, th = box.clientHeight;
    const k = Math.min(tw / w, th / h) * 0.92;
    const stage = document.createElement("div");
    stage.style.cssText = `position:absolute;left:0;top:0;width:${sw}px;height:${sh}px;container-type:size;transform-origin:0 0;` +
      `transform:translate(${(tw - w * k) / 2 - x * k}px, ${(th - h * k) / 2 - y * k}px) scale(${k});pointer-events:none;`;
    const copy = node.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[data-edit-ui]").forEach((n) => n.remove());
    copy.style.display = "flex";
    stage.appendChild(copy);
    host.current?.replaceChildren(stage);
    setCopied(true);
  }, [e]);
  const w = Math.max(1, e.width), h = Math.max(1, e.height);
  const k = Math.min(100 / w, 100 / h) * 0.92;
  return (
    <span ref={tile} className="relative isolate block aspect-video overflow-hidden bg-[#0b1628]" aria-hidden>
      {!copied && (
        <span className="pointer-events-none absolute block" style={{ width: `${100 * k}%`, height: `${100 * k}%`, left: `${(100 - w * k) / 2 - e.x * k}%`, top: `${(100 - h * k) / 2 - e.y * k}%`, containerType: "size" }}>
          <BoardElements elements={[{ ...e, hidden: false }]} />
        </span>
      )}
      <span ref={host} className="pointer-events-none absolute inset-0 block" />
    </span>
  );
}
