/**
 * The list of parts, drawn and clicked: the side buttons move a part with its
 * frame, and every kind of live content can be added - not only the three
 * that once had buttons of their own.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_TV_CONFIG, type TvConfig } from "@/tv/config";
import { BINDING_LABELS, ELEMENT_BINDINGS, boundsOf, liveBox, liveFrames, normalizeElements, sectionOf, sideOf } from "@/tv/elements";
import { LiveListTools, liveParts } from "./LiveListTools";
import { PREMIUM_DESIGNS } from "@/tv/premiumDesigns";
import { ElementEditingProvider } from "./ElementEditingProvider";
import { ElementsEditor } from "./ElementsEditor";
import { PartsContent } from "./PartsContent";
import { KitSaveForm } from "./DesignLibrary";
import { kitOf } from "@/tv/kitReset";
import { Toaster } from "sonner";

afterEach(cleanup);
// The shared library is read through the editor's query client; here it answers nothing (no network in a test).
const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, enabled: false } } });

let latest: TvConfig;
function Harness({ start }: { start: TvConfig }) {
  const [config, setConfig] = useState(start);
  latest = config;
  return (
    <QueryClientProvider client={queryClient}><ElementEditingProvider>
      <ElementsEditor config={config} onEdit={(_key, update) => setConfig((c) => update(c))} />
    </ElementEditingProvider></QueryClientProvider>
  );
}
const board = (): TvConfig => ({ ...structuredClone(DEFAULT_TV_CONFIG), ...structuredClone(PREMIUM_DESIGNS[1].values) } as TvConfig);
const sideOfPart = (name: string) => {
  const e = latest.elements.find((x) => x.name === name)!;
  return sideOf(boundsOf(latest.elements, sectionOf(latest.elements, e.id)));
};

describe("ElementsEditor - sides and live content", () => {
  it("on a board of parts leaves the content's sides to the layout tab, and keeps the decorations' here", () => {
    render(<Harness start={board()} />);
    // The frames of content: their side is chosen in the layout tab, not here as well.
    expect(screen.queryByRole("button", { name: "תפילות היום לשמאל" })).toBeNull();
    expect(screen.queryByRole("button", { name: "שיעורי היום לשמאל" })).toBeNull();
    // The rest - what is not a frame of content - keeps its sides in this list.
    const content = new Set(liveFrames(latest.elements).flatMap((f) => f.ids));
    const other = latest.elements.find((e) => !content.has(e.id));
    if (other) expect(screen.getByRole("button", { name: `${other.name} לימין` })).toBeTruthy();
    // Every part can still be chosen to drag by hand.
    expect(screen.getByRole("button", { name: "הזזה ידנית של תפילות היום" })).toBeTruthy();
  });

  it("offers every kind of live content, and adds the announcements in a frame", () => {
    render(<PartsHarness start={board()} />);
    const picker = screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }) as HTMLSelectElement;
    expect(picker.options).toHaveLength(ELEMENT_BINDINGS.length);
    for (const b of ["zmanim", "announcements", "logos", "dafYomi", "seasonal"] as const)
      expect([...picker.options].some((o) => o.textContent?.startsWith(BINDING_LABELS[b]))).toBe(true);
    const before = latest.elements.length;
    fireEvent.change(picker, { target: { value: "announcements" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    // In the board's look: a copy of its arch, its heading and the content.
    const added = latest.elements.slice(before);
    expect(added.map((e) => e.kind).sort()).toEqual(["image", "text", "text"]);
    const content = latest.elements.find((e) => e.binding === "announcements")!;
    expect(content.name).toBe("הודעות");
    // Added in the middle; the side buttons take it, frame and all, to a side.
    expect(sideOfPart("הודעות")).toBe("center");
    expect(sectionOf(latest.elements, content.id)).toHaveLength(3);
    // To the right it goes alone: the centre frame it was dropped onto stays.
    const centre = latest.elements.find((e) => e.name === "מסגרת מרכזית ופמוטים")!;
    fireEvent.click(screen.getByRole("button", { name: "הודעות לימין" }));
    expect(sideOfPart("הודעות")).toBe("right");
    expect(sideOfPart("כותרת הודעות")).toBe("right");
    expect(latest.elements.find((e) => e.name === "מסגרת מרכזית ופמוטים")).toEqual(centre);
    // Where the prayers stand it goes over them: they are not pushed into the middle, over the clock.
    const prayers = latest.elements.find((e) => e.name === "תפילות היום")!;
    fireEvent.click(screen.getByRole("button", { name: "הודעות לשמאל" }));
    expect(sideOfPart("הודעות")).toBe("left");
    expect(latest.elements.find((e) => e.name === "תפילות היום")).toEqual(prayers);
  });
});

function PartsHarness({ start, layoutOnly = false, withKitForm = false }: { start: TvConfig; layoutOnly?: boolean; withKitForm?: boolean }) {
  const [config, setConfig] = useState(start);
  latest = config;
  return (
    // Both tabs of a board of parts: its layout, and the parts, where content is added.
    <QueryClientProvider client={queryClient}><ElementEditingProvider>
      <PartsContent config={config} onEdit={(_key, update) => setConfig((c) => update(c))} onManual={() => {}} />
      {!layoutOnly && <ElementsEditor config={config} onEdit={(_key, update) => setConfig((c) => update(c))} />}
      {/* Saving the board as a kit: the one form, of the button beside the board (SaveKitButton). */}
      {withKitForm && <KitSaveForm config={config} onEdit={(_key, update) => setConfig((c) => update(c))} onDone={() => {}} />}
    </ElementEditingProvider></QueryClientProvider>
  );
}
const named = (name: string) => latest.elements.find((e) => e.name === name)!;

describe("PartsContent - the layout tab of a board of parts", () => {
  it("lists the frames on the board, each with what it shows", () => {
    render(<PartsHarness start={board()} />);
    const prayers = screen.getByRole("combobox", { name: "מה מציגה זמני תפילות" }) as HTMLSelectElement;
    expect(prayers.value).toBe("prayers");
    expect(prayers.options).toHaveLength(ELEMENT_BINDINGS.length);
    expect((screen.getByRole("combobox", { name: "מה מציגה שיעורי תורה" }) as HTMLSelectElement).value).toBe("lessons");
  });

  it("makes the arch of the prayers show the day's times: same arch, its heading changed", () => {
    render(<PartsHarness start={board()} />);
    const arch = named("מסגרת תפילות");
    fireEvent.change(screen.getByRole("combobox", { name: "מה מציגה זמני תפילות" }), { target: { value: "zmanim" } });
    const content = latest.elements.find((e) => e.binding === "zmanim")!;
    expect(content.name).toBe("זמני היום");
    expect(latest.elements.some((e) => e.binding === "prayers")).toBe(false);
    expect(named("כותרת זמני היום").text).toBe("זמני היום");
    // The arch itself: the same picture, in the same place.
    const after = latest.elements.find((e) => e.id === arch.id)!;
    expect({ ...after, name: arch.name }).toEqual(arch);
    expect(screen.getByRole("combobox", { name: "מה מציגה זמני היום" })).toBeTruthy();
  });

  it("adds a new frame in the board's own look, and sends it to a side alone", () => {
    render(<PartsHarness start={board()} />);
    const before = latest.elements.length;
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "announcements" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const added = latest.elements.slice(before);
    // A copy of an arch of the board - its picture - not a dark box.
    expect(added.some((e) => e.kind === "image" && e.crop)).toBe(true);
    expect(added.some((e) => e.kind === "box")).toBe(false);
    expect(added.find((e) => e.binding === "announcements")).toBeTruthy();
    expect(added.find((e) => e.kind === "text" && !e.binding)?.text).toBe("הודעות");
    expect(sideOfPart("הודעות")).toBe("center");
    const untouched = latest.elements.slice(0, before);
    fireEvent.click(screen.getByRole("button", { name: "הודעות לשמאל" }));
    expect(sideOfPart("הודעות")).toBe("left");
    // The prayers stood there: the new frame stands over them, nothing else moved.
    expect(latest.elements.slice(0, before)).toEqual(untouched);
  });

  it("hides a frame whole and brings it back; a shared frame keeps standing", () => {
    render(<PartsHarness start={board()} layoutOnly />);
    fireEvent.click(screen.getByRole("button", { name: "הסתרת זמני תפילות" }));
    for (const n of ["תפילות היום", "כותרת תפילות", "מסגרת תפילות"]) expect(named(n).hidden).toBe(true);
    expect(named("שיעורי היום").hidden).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "הצגת זמני תפילות" }));
    for (const n of ["תפילות היום", "כותרת תפילות", "מסגרת תפילות"]) expect(named(n).hidden).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "הסתרת פרשת השבוע" }));
    expect(named("פרשת השבוע").hidden).toBe(true);
    expect(named("מסגרת מרכזית ופמוטים").hidden).toBe(false);
    expect(named("התאריך העברי").hidden).toBe(false);
  });

  it("puts the lessons on the left from here too, with their frame", () => {
    render(<PartsHarness start={board()} />);
    fireEvent.click(screen.getByRole("button", { name: "שיעורי תורה לשמאל" }));
    expect(sideOfPart("מסגרת שיעורים")).toBe("left");
    expect(sideOfPart("תפילות היום")).toBe("right");
    expect(screen.getByRole("button", { name: "זמני תפילות לימין" }).getAttribute("aria-pressed")).toBe("true");
  });
});

describe("a long notice: shrunk, or the moving curtain", () => {
  // One place for it: the panel by the board, "התוכן" (LiveListTools) - the list of frames no longer asks it too.
  function ContentHarness({ start }: { start: TvConfig }) {
    const [config, setConfig] = useState(start);
    latest = config;
    return <LiveListTools parts={liveParts(config.elements)} config={config}
      onPatch={(id, patch) => setConfig((c) => ({ ...c, elements: c.elements.map((e) => (e.id === id ? { ...e, ...patch } : e)) }))} />;
  }
  it("is chosen per frame, kept through saving, and offered only where content can move", () => {
    const start = board();
    start.elements = [...start.elements, ...liveBox("announcements")];
    render(<ContentHarness start={start} />);
    expect(screen.queryByRole("radiogroup", { name: /שורות בעמוד|כשלא נכנס - / })).toBeNull();
    const fit = screen.getByRole("radiogroup", { name: `כשהתוכן לא נכנס ב${BINDING_LABELS.announcements}` });
    const choice = (name: string) => within(fit).getByRole("radio", { name });
    expect(choice("בלי גלילה").getAttribute("aria-checked")).toBe("true");
    // One name for not moving, wherever it is asked; what it does here is in its hint.
    expect(within(fit).getAllByRole("radio").map((o) => o.textContent)).toEqual(["בלי גלילה", "גלילה עם עצירות", "וילון רציף"]);
    expect(choice("בלי גלילה").getAttribute("title")).toBe("התוכן מוקטן כדי שייכנס");
    fireEvent.click(choice("וילון רציף"));
    const notice = latest.elements.find((e) => e.binding === "announcements")!;
    expect(notice.scroll).toBe("loop");
    expect(normalizeElements(latest.elements).find((e) => e.id === notice.id)!.scroll).toBe("loop");
    // A list pages by default; a clock has nothing to move.
    expect(within(screen.getByRole("radiogroup", { name: `כשהתוכן לא נכנס ב${BINDING_LABELS.lessons}` })).getByRole("radio", { name: "בלי גלילה" }).getAttribute("title")).toBe("הרשימה מתחלקת לעמודים שמתחלפים");
    expect(screen.queryByRole("radiogroup", { name: new RegExp(`לא נכנס ב${BINDING_LABELS.analog}`) })).toBeNull();
    fireEvent.click(choice("בלי גלילה"));
    expect(latest.elements.find((e) => e.id === notice.id)!.scroll).toBeUndefined();
  });
  it("is not asked a second time in the list of frames", () => {
    render(<PartsHarness start={board()} />);
    expect(screen.queryByRole("radiogroup", { name: /^כשלא נכנס - / })).toBeNull();
  });
});

describe("PartsContent - more options of a frame", () => {
  it("takes turns with more content, for the seconds chosen", () => {
    render(<PartsHarness start={board()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "הוספת תוכן מתחלף לזמני תפילות" }), { target: { value: "announcements" } });
    const prayers = latest.elements.find((e) => e.binding === "prayers")!;
    expect(prayers.alternates).toEqual(["announcements"]);
    expect(screen.getByText(/מתחלפת עם 1/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "הגדלת שניות לכל תוכן בזמני תפילות" }));
    expect(latest.elements.find((e) => e.binding === "prayers")!.alternateSeconds).toBe(25);
    fireEvent.click(screen.getByRole("button", { name: "בלי הודעות בזמני תפילות" }));
    expect(latest.elements.find((e) => e.binding === "prayers")!.alternates).toBeUndefined();
  });

  it("chooses the day's times from the frame itself", () => {
    render(<PartsHarness start={board()} />);
    fireEvent.change(screen.getByRole("combobox", { name: "מה מציגה זמני תפילות" }), { target: { value: "zmanim" } });
    const box = screen.getAllByRole("checkbox").find((c) => c.parentElement?.textContent === "עלות השחר") as HTMLInputElement;
    expect(box.checked).toBe(true);
    fireEvent.click(box);
    expect(latest.elements.find((e) => e.binding === "zmanim")!.zmanKeys).not.toContain("alot");
    // No panel behind it unless asked: the kit's own look. Switched on, and off again.
    const panel = screen.getByRole("switch", { name: "רקע חלק מאחורי זמני היום" });
    expect(panel.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(panel);
    expect(latest.elements.find((e) => e.binding === "zmanim")!.backdrop).toBe(true);
    fireEvent.click(panel);
    expect(latest.elements.find((e) => e.binding === "zmanim")!.backdrop).toBeUndefined();
  });

  it("offers the symbol over the arch where the drawing has one", () => {
    render(<PartsHarness start={{ ...board(), elements: structuredClone(PREMIUM_DESIGNS[0].values.elements!) }} />);
    fireEvent.change(screen.getByRole("combobox", { name: "הסמל בראש זמני תפילות" }), { target: { value: "none" } });
    expect(latest.elements.filter((e) => e.symbol)).toHaveLength(1);
    expect((screen.getByRole("combobox", { name: "הסמל בראש זמני תפילות" }) as HTMLSelectElement).value).toBe("none");
  });

  it("replaces, from the message, the frame a new one was sent over", async () => {
    render(<><PartsHarness start={board()} /><Toaster /></>);
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "announcements" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    fireEvent.click(screen.getByRole("button", { name: "הודעות לשמאל" }));
    fireEvent.click(await screen.findByRole("button", { name: 'להחליף את "זמני תפילות"' }));
    for (const n of ["תפילות היום", "כותרת תפילות", "מסגרת תפילות"]) expect(named(n).hidden).toBe(true);
    expect(latest.elements.find((e) => e.binding === "announcements")!.hidden).toBe(false);
  }, 20_000); // A whole board drawn and a message waited for: slow when the computer is busy.
});

describe("several at once, and back to the kit", () => {
  it("hides and shows several frames together, in one step", () => {
    render(<PartsHarness start={board()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת זמני תפילות" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת שיעורי תורה" }));
    expect(screen.getByText("נבחרו 2")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: /הסתרת הנבחרות/ }));
    for (const n of ["תפילות היום", "מסגרת תפילות", "שיעורי היום", "מסגרת שיעורים"]) expect(named(n).hidden).toBe(true);
    expect(named("פרשת השבוע").hidden).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: /הצגת הנבחרות/ }));
    for (const n of ["תפילות היום", "מסגרת תפילות", "שיעורי היום", "מסגרת שיעורים"]) expect(named(n).hidden).toBe(false);
  });

  it("puts the board back as the kit made it, after asking", async () => {
    const start = { ...structuredClone(DEFAULT_TV_CONFIG), ...structuredClone(PREMIUM_DESIGNS[0].values) } as TvConfig;
    render(<PartsHarness start={start} />);
    fireEvent.change(screen.getByRole("combobox", { name: "מה מציגה זמני תפילות" }), { target: { value: "zmanim" } });
    fireEvent.click(screen.getByRole("button", { name: "הסתרת שיעורי תורה" }));
    const ask = vi.spyOn(window, "confirm").mockReturnValueOnce(false).mockReturnValueOnce(true);
    fireEvent.click(screen.getByTestId("parts-reset"));
    await waitFor(() => expect(ask).toHaveBeenCalledTimes(1));
    expect(latest.elements.some((e) => e.binding === "zmanim")).toBe(true);
    fireEvent.click(screen.getByTestId("parts-reset"));
    await waitFor(() => expect(latest.elements).toEqual(PREMIUM_DESIGNS[0].values.elements));
    expect(ask).toHaveBeenCalledTimes(2);
    ask.mockRestore();
  });

  it("hides, shows, locks and frees several parts of the list together", () => {
    render(<Harness start={board()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת עמוד שיש שמאל" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת עמוד שיש ימין" }));
    fireEvent.click(screen.getByRole("button", { name: "הסתרה לנבחרים" }));
    expect(named("עמוד שיש שמאל").hidden && named("עמוד שיש ימין").hidden).toBe(true);
    expect(named("מסגרת תפילות").hidden).toBe(false);
    fireEvent.click(screen.getByRole("button", { name: "נעילה לנבחרים" }));
    expect(named("עמוד שיש שמאל").locked && named("עמוד שיש ימין").locked).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: "שחרור לנבחרים" }));
    fireEvent.click(screen.getByRole("button", { name: "הצגה לנבחרים" }));
    expect(named("עמוד שיש שמאל").hidden || named("עמוד שיש ימין").locked).toBe(false);
  });
});

describe("the letters, from one bar", () => {
  it("sizes, sets the font, bold, alignment and wrapping of the chosen text, and its words", () => {
    const start = { ...structuredClone(DEFAULT_TV_CONFIG), ...structuredClone(PREMIUM_DESIGNS[0].values) } as TvConfig;
    render(<Harness start={start} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת כותרת תפילות" }));
    const tools = screen.getByTestId("element-text-tools");
    const size = named("כותרת תפילות").fontSize;
    fireEvent.click(screen.getByRole("button", { name: "הגדלת גודל הטקסט" }));
    expect(named("כותרת תפילות").fontSize).toBeCloseTo(size + 0.25);
    fireEvent.change(screen.getByRole("combobox", { name: "גופן" }), { target: { value: "david" } });
    fireEvent.click(screen.getByRole("button", { name: "מודגש" }));
    fireEvent.click(screen.getByRole("button", { name: "יישור לימין" }));
    fireEvent.click(screen.getByRole("button", { name: "גלישת שורות" }));
    expect(named("כותרת תפילות")).toMatchObject({ font: "david", weight: "normal", align: "right", wrap: false });
    fireEvent.change(screen.getByRole("textbox", { name: "מה כתוב בטקסט" }), { target: { value: "תפילות השבוע" } });
    expect(latest.elements.find((e) => e.text === "תפילות השבוע")).toBeTruthy();
    // One bar: no second size field, no second words field, in the same panel.
    expect(screen.queryByRole("spinbutton", { name: "גודל טקסט" })).toBeNull();
    expect(screen.queryByLabelText("תוכן האלמנט")).toBeNull();
    expect(tools).toBeTruthy();
  });

  it("changes several texts at once", () => {
    const start = { ...structuredClone(DEFAULT_TV_CONFIG), ...structuredClone(PREMIUM_DESIGNS[0].values) } as TvConfig;
    render(<Harness start={start} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת כותרת תפילות" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "בחירת כותרת שיעורים" }));
    expect(screen.getByText("הטקסט של: 2 טקסטים")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "צל לטקסט" }));
    expect(named("כותרת תפילות").shadow && named("כותרת שיעורים").shadow).toBe(true);
    // Several texts have no one set of words to write.
    expect(screen.queryByRole("textbox", { name: "מה כתוב בטקסט" })).toBeNull();
  });
});

describe("adding content: where it goes, in the kit's look", () => {
  const where = (name: RegExp) => fireEvent.click(screen.getByRole("radio", { name }));
  it("in a new frame, as the kit's frames are, with nothing behind", () => {
    render(<PartsHarness start={board()} />);
    const before = latest.elements.length;
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "amudYomi" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const added = latest.elements.slice(before);
    expect(added.some((e) => e.kind === "image" && e.crop)).toBe(true);
    expect(added.find((e) => e.binding === "amudYomi")!.backdrop).toBeUndefined();
  });

  it("instead of what a frame shows: the frame stays, its content changes", () => {
    render(<PartsHarness start={board()} />);
    const count = latest.elements.length;
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "dafYomi" } });
    where(/במקום התוכן של מסגרת קיימת/);
    const frame = screen.getByRole("combobox", { name: "איזו מסגרת" }) as HTMLSelectElement;
    const lessons = [...frame.options].find((o) => o.textContent?.startsWith("שיעורי תורה"))!;
    expect((lessons.parentElement as HTMLOptGroupElement).label).toBe("בצד ימין");
    fireEvent.change(frame, { target: { value: lessons.value } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    expect(latest.elements).toHaveLength(count);
    expect(latest.elements.find((e) => e.id === lessons.value)!.binding).toBe("dafYomi");
  });

  it("instead of words written by hand: they are in the list, by their side, and take the content in their place", () => {
    render(<PartsHarness start={board()} />);
    const text = latest.elements.find((e) => e.kind === "text" && !e.binding && e.text.trim() && !latest.elements.some((x) => x.binding && sectionOf(latest.elements, e.id).includes(x.id)));
    expect(text).toBeTruthy();
    if (!text) return;
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "parasha" } });
    where(/במקום התוכן של מסגרת קיימת/);
    const frame = screen.getByRole("combobox", { name: "איזו מסגרת" }) as HTMLSelectElement;
    const option = [...frame.options].find((o) => o.value === text.id)!;
    expect(option.textContent).toContain("טקסט קבוע");
    fireEvent.change(frame, { target: { value: text.id } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    expect(latest.elements.find((e) => e.id === text.id)!.binding).toBe("parasha");
    // Into a frame, beside: only frames of live content.
    where(/בתוך מסגרת קיימת/);
    const into = screen.getByRole("combobox", { name: "איזו מסגרת" }) as HTMLSelectElement;
    expect([...into.options].some((o) => o.textContent?.includes("טקסט קבוע"))).toBe(false);
  });

  it("into a frame, beside what it shows: the daf yomi under the parasha", () => {
    render(<PartsHarness start={board()} />);
    const parasha = latest.elements.find((e) => e.binding === "parasha")!;
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "dafYomi" } });
    where(/בתוך מסגרת קיימת/);
    fireEvent.change(screen.getByRole("combobox", { name: "איזו מסגרת" }), { target: { value: parasha.id } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const daf = latest.elements.find((e) => e.binding === "dafYomi")!;
    expect(daf.y).toBeGreaterThan(parasha.y);
    expect(latest.elements.find((e) => e.id === parasha.id)!.height).toBeLessThan(parasha.height);
    expect(sectionOf(latest.elements, parasha.id)).toContain(daf.id);
  });

  it("is in one place, with the parts, on every board; the layout tab of a board of parts points there", () => {
    render(<PartsHarness start={board()} />);
    expect(screen.getAllByTestId("add-content")).toHaveLength(1);
    expect(screen.getByTestId("elements-editor").contains(screen.getByTestId("add-content"))).toBe(true);
    expect(screen.getByTestId("add-content-elsewhere")).toBeTruthy();
    cleanup();
    render(<Harness start={{ ...board(), screenLayout: "rotate" }} />);
    expect(screen.getAllByTestId("add-content")).toHaveLength(1);
    expect(screen.getByRole("radiogroup", { name: "איפה להוסיף" })).toBeTruthy();
  });
});

describe("the board kept as a kit of one's own", () => {
  it("is saved whole - its layout too - and shows among one's kits; the same name replaces it", async () => {
    const start = { ...structuredClone(DEFAULT_TV_CONFIG), ...structuredClone(PREMIUM_DESIGNS[0].values) } as TvConfig;
    render(<PartsHarness start={start} withKitForm />);
    // The list of frames has no save of its own: it points to the one beside the board.
    expect(screen.queryByTestId("parts-save-kit")).toBeNull();
    expect(screen.getByTestId("parts-save-kit-pointer")).toBeTruthy();
    fireEvent.change(screen.getByRole("combobox", { name: "מה מציגה זמני תפילות" }), { target: { value: "zmanim" } });
    fireEvent.change(screen.getByRole("textbox", { name: "שם הערכה" }), { target: { value: "ארבע קשתות" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירת הערכה" }));
    await waitFor(() => expect(latest.designs).toHaveLength(1));
    const kit = latest.designs[0];
    expect(kit.name).toBe("ארבע קשתות");
    expect(kit.parts).toContain("layout");
    expect(kit.values.screenLayout).toBe("composition");
    expect(kit.values.elements).toEqual(latest.elements);
    // The board's kit is now this one: "איפוס הכול" goes back to it.
    expect(kitOf(latest)?.id).toBe(kit.id);
    // Saved again under the same name, after asking: replaced, not doubled.
    const ask = vi.spyOn(window, "confirm").mockReturnValue(true);
    fireEvent.click(screen.getByRole("button", { name: "הסתרת שיעורי תורה" }));
    fireEvent.change(screen.getByRole("textbox", { name: "שם הערכה" }), { target: { value: "ארבע קשתות" } });
    fireEvent.click(screen.getByRole("button", { name: "שמירת הערכה" }));
    await waitFor(() => expect(ask).toHaveBeenCalled());
    await waitFor(() => expect(latest.designs[0].values.elements!.some((e) => e.hidden)).toBe(true));
    expect(latest.designs).toHaveLength(1);
    expect(latest.designs[0].id).toBe(kit.id);
    expect(latest.designs[0].values.elements!.some((e) => e.hidden)).toBe(true);
    ask.mockRestore();
  });
});

describe("content changing frames, a frame like the middle's, one's own boxes, and the letters of new content", () => {
  it("swaps what two frames show from a frame's row", () => {
    render(<PartsHarness start={board()} />);
    const lessons = latest.elements.find((e) => e.binding === "lessons")!;
    const parasha = latest.elements.find((e) => e.binding === "parasha")!;
    fireEvent.change(screen.getByRole("combobox", { name: "להחליף תוכן של שיעורי תורה עם" }), { target: { value: parasha.id } });
    expect(latest.elements.find((e) => e.id === lessons.id)!.binding).toBe("parasha");
    expect(latest.elements.find((e) => e.id === parasha.id)!.binding).toBe("lessons");
  });

  it("adds a frame in the middle's style when asked", () => {
    render(<PartsHarness start={board()} />);
    const before = latest.elements.length;
    const parasha = latest.elements.find((e) => e.binding === "parasha")!;
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "amudYomi" } });
    fireEvent.change(screen.getByRole("combobox", { name: "בסגנון של" }), { target: { value: parasha.id } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const frame = latest.elements.slice(before).find((e) => e.kind === "image")!;
    expect(frame.crop).toEqual(latest.elements.find((e) => e.name === "מסגרת מרכזית ופמוטים")!.crop);
  });

  it("keeps a frame in one's parts and boxes, and adds it again from the list", async () => {
    render(<PartsHarness start={board()} />);
    const row = screen.getByRole("combobox", { name: "מה מציגה זמני תפילות" }).closest("[data-frame-of]") as HTMLElement;
    fireEvent.click(within(row).getByRole("button", { name: "שמירת זמני תפילות בחלקים שלי" }));
    fireEvent.change(within(row).getByRole("textbox", { name: "שם לתיבה של זמני תפילות" }), { target: { value: "תפילות בזהב" } });
    fireEvent.click(within(row).getByRole("button", { name: /^שמירה$/ }));
    await waitFor(() => expect(latest.elementLibrary.map((l) => l.name)).toEqual(["תפילות בזהב"]));
    const before = latest.elements.length;
    const picker = screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }) as HTMLSelectElement;
    const mine = [...picker.options].find((o) => o.textContent === "תפילות בזהב")!;
    fireEvent.change(picker, { target: { value: mine.value } });
    expect(screen.queryByRole("radiogroup", { name: "איפה להוסיף" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const added = latest.elements.slice(before);
    expect(added.length).toBe(latest.elementLibrary[0].elements.length);
    expect(new Set(added.map((e) => e.group)).size).toBe(1);
    expect(added.every((e) => !latest.elementLibrary[0].elements.some((k) => k.id === e.id))).toBe(true);
  });

  it("writes new content in the letters set once, and leaves what is on the board", () => {
    render(<PartsHarness start={board()} />);
    const was = latest.elements.map((e) => ({ ...e }));
    fireEvent.change(screen.getByRole("combobox", { name: "גופן לתוכן חדש" }), { target: { value: "david" } });
    fireEvent.change(screen.getByRole("combobox", { name: "גודל לתוכן חדש" }), { target: { value: "1.3" } });
    expect(latest.elementDefaults).toMatchObject({ font: "david", scale: 1.3 });
    expect(latest.elements).toEqual(was);
    fireEvent.change(screen.getByRole("combobox", { name: "איזה תוכן להוסיף" }), { target: { value: "seasonal" } });
    fireEvent.click(screen.getByRole("button", { name: "הוספה" }));
    const seasonal = latest.elements.find((e) => e.binding === "seasonal")!;
    expect(seasonal.font).toBe("david");
  });
});
