/**
 * What a part of the board shows, chosen where the gabbai points at it: a
 * text clicked on the board ("שבת שלום") becomes the parasha, the parasha
 * takes turns with the daf yomi, and back to the words written by hand - in
 * its own place, size and letters. One list of contents everywhere, by what
 * they are about (BINDING_GROUPS).
 */
import { Hint } from "@/components/InfoTip";
import {
  BINDING_GROUPS, BINDING_LABELS, setAlternates, setContent, setFixedText, type BoardElement, type ElementBinding,
} from "@/tv/elements";
import { itemChipClass } from "./Notice";
import { ChipRemove } from "./ReadyShelf";
import { SELECT_CLASS, Stepper } from "./editorParts";

/** The contents, by what they are about; `skip` are left out, `marked` get "(כבר על הלוח)". */
export function BindingOptions({ skip = [], marked }: { skip?: readonly ElementBinding[]; marked?: ReadonlySet<ElementBinding> }) {
  return (
    <>
      {BINDING_GROUPS.map(([name, list]) => {
        const here = list.filter((b) => !skip.includes(b));
        return here.length > 0 && (
          <optgroup key={name} label={name}>
            {here.map((b) => <option key={b} value={b}>{BINDING_LABELS[b]}{marked?.has(b) ? " (כבר על הלוח)" : ""}</option>)}
          </optgroup>
        );
      })}
    </>
  );
}

export function ShownHere({ elements, part, line, onCommit }: {
  elements: BoardElement[];
  /** A text of the board: words written by hand, or live content. */
  part: BoardElement;
  /** One of several lines in the container ("בשורה העליונה"): named by its place, which stays when what it shows changes. */
  line?: string;
  onCommit: (next: BoardElement[], what: string) => void;
}) {
  const turns = part.alternates ?? [];
  const seconds = part.alternateSeconds ?? 20;
  const choose = (value: string) => {
    if (value === (part.binding ?? "")) return;
    onCommit(value ? setContent(elements, part.id, value as ElementBinding) : setFixedText(elements, part.id), "shown");
  };
  const setTurns = (list: ElementBinding[], s = seconds) => onCommit(setAlternates(elements, part.id, list, s), "turns");
  const many = Boolean(line);
  const name = line ?? "כאן";
  return (
    <div className="space-y-2 rounded-md border border-primary/30 bg-primary/5 p-2 text-xs" data-testid="shown-here">
      <label className="flex flex-wrap items-center gap-2 font-medium">
        {`מה מוצג ${name}`}
        <select aria-label={`מה מוצג ${name}`} value={part.binding ?? ""} onChange={(ev) => choose(ev.target.value)} className={`${SELECT_CLASS} min-w-0 flex-1`}>
          <option value="">טקסט קבוע - כותבים בו ביד</option>
          <BindingOptions />
        </select>
      </label>
      {part.binding ? (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-muted-foreground">מתחלף בתורות עם</span>
            {turns.map((b) => (
              <span key={b} className={itemChipClass()}>
                {BINDING_LABELS[b]}
                <ChipRemove label={`בלי ${BINDING_LABELS[b]} בתורות`} onClick={() => setTurns(turns.filter((x) => x !== b))} />
              </span>
            ))}
            {turns.length < 5 && (
              <select aria-label={many ? `הוספת תוכן שמתחלף בתורות ${name}` : "הוספת תוכן שמתחלף בתורות"} value="" className={SELECT_CLASS}
                onChange={(ev) => ev.target.value && setTurns([...turns, ev.target.value as ElementBinding])}>
                <option value="">{turns.length ? "+ עוד…" : "+ להוסיף…"}</option>
                <BindingOptions skip={[part.binding, ...turns]} />
              </select>
            )}
          </div>
          {turns.length > 0 && (
            <div className="flex items-center gap-2 text-muted-foreground">
              כל תוכן מוצג
              <Stepper label="שניות לכל תוכן בתורות" value={seconds} min={5} max={300} step={5} format={(v) => `${v} שניות`}
                onChange={(v) => setTurns(turns, v)} />
            </div>
          )}
          {!many && <Hint>מתעדכן לבד מלוח השנה ומהנתונים של בית הכנסת. "טקסט קבוע" ברשימה מחזיר את מה שהיה כתוב כאן.</Hint>}
        </div>
      ) : (
        !many && <Hint>אפשר להחליף את הטקסט בתוכן שמתעדכן לבד - פרשת השבוע, דף יומי, תאריך עברי - באותו מקום ובאותו גופן.</Hint>
      )}
    </div>
  );
}
