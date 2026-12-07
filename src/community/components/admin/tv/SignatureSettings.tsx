/**
 * The synagogue's signature on every page of the board (signature.ts): the
 * gabbai turns it on, and decides what is in it - "בס״ד", the logo of
 * קרובים, the rabbi's card and its words and phone, where the card stands.
 * It belongs to the whole board, not to a page or an occasion: every page
 * carries it, so it is edited on the board itself (`editBoard`).
 */
import { Input } from "@/components/ui/input";
import type { TvConfig } from "@/tv/config";
import { KAROVIM_LOGO, type SignatureCardPlace, type TvSignature } from "@/tv/signature";
import { Segments, SwitchRow } from "./editorParts";

const PLACES: ReadonlyArray<{ id: SignatureCardPlace; name: string }> = [
  { id: "left", name: "משמאל" },
  { id: "center", name: "באמצע" },
  { id: "right", name: "מימין" },
];

export function SignatureSettings({ board, editBoard }: { board: TvConfig; editBoard: (key: string, update: (c: TvConfig) => TvConfig) => void }) {
  const s = board.signature;
  const set = (key: string, patch: Partial<TvSignature>) => editBoard(`signature:${key}`, (c) => ({ ...c, signature: { ...c.signature, ...patch } }));
  return (
    <div className="space-y-3" data-testid="signature-settings">
      <SwitchRow label="בכל עמוד: בס״ד, הלוגו וכרטיס הרב" ariaLabel="חתימה בכל עמוד" checked={s.enabled} onChange={(on) => set("on", { enabled: on })} />
      {s.enabled && (
        <>
          <div className="flex flex-wrap gap-x-5 gap-y-2">
            <SwitchRow label='בס"ד למעלה' checked={s.bsd} onChange={(on) => set("bsd", { bsd: on })} />
            <SwitchRow label="הלוגו של קרובים מימין למעלה" checked={Boolean(s.logo)} onChange={(on) => set("logo", { logo: on ? KAROVIM_LOGO : null })} />
            <SwitchRow label="כרטיס הרב למטה, עם קוד לסריקה" checked={s.card} onChange={(on) => set("card", { card: on })} />
          </div>
          {s.card && (
            <div className="grid gap-2 sm:grid-cols-3">
              <label className="text-xs">
                שורה עליונה
                <Input className="mt-1 h-9" value={s.topic} maxLength={40} aria-label="השורה העליונה בכרטיס" onChange={(e) => set("topic", { topic: e.target.value })} />
              </label>
              <label className="text-xs">
                שם
                <Input className="mt-1 h-9" value={s.name} maxLength={40} aria-label="השם בכרטיס" onChange={(e) => set("name", { name: e.target.value })} />
              </label>
              <label className="text-xs">
                טלפון (הקוד לסריקה מחייג אליו)
                <Input className="mt-1 h-9" dir="ltr" inputMode="tel" value={s.phone} maxLength={20} aria-label="הטלפון בכרטיס" onChange={(e) => set("phone", { phone: e.target.value.replace(/[^\d+\- ]/g, "") })} />
              </label>
            </div>
          )}
          {s.card && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <span>מקום הכרטיס:</span>
              <Segments label="מקום הכרטיס בתחתית" value={s.cardPlace} options={PLACES} onChange={(v) => set("place", { cardPlace: v })} />
            </div>
          )}
          <p className="text-xs text-muted-foreground">מופיע בכל העמודים ובכל העיצובים, גם במועדים. כיתוב או לוגו שנופלים עליו זזים הצידה לבד.</p>
        </>
      )}
    </div>
  );
}
