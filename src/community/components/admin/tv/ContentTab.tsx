/**
 * The content tab: the signature, what has passed and how the frames turn, the running ticker, and the
 * reminders and countdowns. Pictures have a tab of their own (PicturesTab); here only the way there.
 * Part of the board editor (TvDesignPanel), which owns the draft and passes in what this tab needs.
 * Everything here reads `scoped` - the board as the screen, page or occasion being worked on has
 * it - which is where the edits go too: what is shown is what is changed.
 */
import { Images } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { TvConfig } from "@/tv/config";
import { AlertsSettings, type ExampleScreen } from "./AlertsSettings";
import type { AlertSimulation } from "./alertSimulation";
import { Section, Stepper, SwitchRow } from "./editorParts";
import { SignatureSettings } from "./SignatureSettings";

export function ContentTab({ scoped, edit, simulation, simulationScreens, sendSimulation, board, editBoard, openPictures }: {
  /** To the pictures tab, where every screen of pictures is edited. */
  openPictures: () => void;
  scoped: TvConfig;
  /** The whole board, and its own edit: for what every page carries alike (the signature). */
  board: TvConfig;
  editBoard: (key: string, update: (c: TvConfig) => TvConfig) => void;
  edit: (key: string, update: (c: TvConfig) => TvConfig) => void;
  /** The reminder's simulation on the preview (alertSimulation.ts). */
  simulation: AlertSimulation;
  /** The connected screens it can be sent to. */
  simulationScreens: ExampleScreen[];
  sendSimulation: (to: string) => void;
}) {
  return (
    <>
      <Section
        id="content-signature"
        title="בכל עמוד: בס״ד, לוגו וכרטיס הרב"
        hint="בס״ד ולוגו של קרובים בפינה הימנית למעלה, ולמטה כרטיס: לכל נושא של יהדות, הרב, הטלפון וקוד לסריקה שמחייג אליו. בכל העמודים ובכל העיצובים של הלוח."
      >
        <SignatureSettings board={board} editBoard={editBoard} />
      </Section>

      <Section
        id="content-keep-past"
        title="תפילה שכבר עברה"
        hint="כשהמתג דלוק: תפילה, שיעור או זמן שהשעה שלהם עברה נשארים באותו צבע כמו שאר השורות - בכל העמודים ובכל הערכות, גם בערכה שתבחרו בעתיד. כשהוא כבוי: כל רשימה לפי מה שנקבע בה (&quot;עמעום מה שכבר עבר&quot;)."
      >
        <SwitchRow
          label="תפילה שעברה נשארת באותו צבע, בכל הלוח"
          ariaLabel="תפילה שעברה נשארת באותו צבע"
          checked={board.keepPast}
          onChange={(on) => editBoard("keep-past", (c) => ({ ...c, keepPast: on }))}
        />
      </Section>

      <Section
        id="content-turns"
        title="החלפת המידע בתוך המסגרות"
        hint="כשהמידע לא נכנס למסגרת בבת אחת - זמני תפילות, שיעורים, זמני היום, הודעות - הוא מתחלף בתוכה דף אחרי דף. גם מסגרת שמחליפה תוכן (למשל דף יומי ועמוד יומי). כשהמתג דלוק: אותו קצב בכל המסגרות, בכל העמודים ובכל הערכות. כשהוא כבוי: כל מסגרת לפי מה שנקבע בה. (זה לא הקצב של המסכים עצמם.)"
      >
        <SwitchRow
          label="קצב אחד לכל המסגרות בלוח"
          ariaLabel="קצב אחד להחלפת המידע במסגרות"
          checked={board.turnSeconds !== null}
          onChange={(on) => editBoard("turn-seconds", (c) => ({ ...c, turnSeconds: on ? 5 : null }))}
        />
        {board.turnSeconds !== null && (
          <span className="flex items-center gap-2 text-sm">
            המידע מתחלף כל:
            <Stepper
              label="כל כמה שניות מתחלף המידע במסגרות"
              value={board.turnSeconds}
              min={3}
              max={60}
              step={1}
              format={(v) => `${v} שניות`}
              onChange={(v) => editBoard("turn-seconds", (c) => ({ ...c, turnSeconds: v }))}
            />
          </span>
        )}
      </Section>

      <Section
        id="content-slideshow"
        title="תמונות"
        hint="כל מה שקשור לתמונות - מסכי תמונות, העלאה, החלפה, מחיקה, מסגרות וקולאז'ים - נמצא בלשונית תמונות."
      >
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <span>מסכי התמונות של הלוח נערכים בלשונית משלהם.</span>
          <Button type="button" size="sm" onClick={openPictures}>
            <Images className="size-4" aria-hidden />
            ללשונית התמונות
          </Button>
        </div>
      </Section>

      <Section
        id="content-ticker"
        title="סרגל הודעה רץ"
        hint="טקסט שנע בתחתית המסך. שימו לב: אנימציה רציפה - בטלוויזיה החלשה נמדדה צריכת מעבד גבוהה (כ-45%) כל עוד הסרגל פעיל."
      >
        <SwitchRow
          label="סרגל ההודעה מוצג בלוח"
          ariaLabel="סרגל ההודעה מוצג בלוח"
          checked={scoped.ticker.enabled}
          onChange={(on) => edit("tk-on", (c) => ({ ...c, ticker: { ...c.ticker, enabled: on } }))}
        />
        <Textarea
          value={scoped.ticker.text}
          maxLength={400}
          placeholder="למשל: ברוכים הבאים · שיעור העמוד היומי בכל יום ב-16:15"
          onChange={(e) =>
            edit("tk-text", (c) => ({ ...c, ticker: { ...c.ticker, text: e.target.value } }))
          }
        />
      </Section>

      <Section
        id="content-reminders"
        title="תזכורות וספירה לאחור"
        hint="תזכורות לפני סוף זמן קריאת שמע, סוף זמן תפילה, שקיעה ועוד: מתי הן מופיעות, באילו שלבים, ואיך הן נראות - צבעים, צורה, גודל ומיקום. ובסוף - ספירה לתפילה הבאה."
      >
        <AlertsSettings
          config={scoped}
          countdown={scoped.countdown.enabled}
          edit={edit}
          simulation={simulation}
          screens={simulationScreens}
          onSend={sendSimulation}
        />
      </Section>
    </>
  );
}
