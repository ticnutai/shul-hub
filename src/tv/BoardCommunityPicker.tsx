/**
 * The synagogue's name on the board, pressed: every synagogue on the system,
 * to move this screen to another (the user, 17.12.2026 - "the same in the
 * app"). For a finger, on a phone or a tablet; a box with a remote has its
 * own menu (ScreenMenu), behind the synagogue's code.
 *
 * A screen not yet paired only shows a synagogue: the choice is kept on it,
 * and it comes up again on the one chosen. A paired screen belongs to its
 * synagogue on the server - it moves there as it does from the remote, and
 * only where its synagogue set no code for that (remoteUnlock("")): a finger
 * must not be the way round a code the remote is asked for.
 */
import { useEffect, useState } from "react";

import { listCommunities, rememberCommunity, remoteUnlock, setDeviceCommunity, type CommunityChoice } from "./device";

export function BoardCommunityPicker({
  open,
  onClose,
  current,
  paired,
}: {
  open: boolean;
  onClose: () => void;
  current: string | null;
  paired: boolean;
}) {
  const [all, setAll] = useState<CommunityChoice[] | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    setNote(null);
    let alive = true;
    listCommunities()
      .then((rows) => alive && setAll(rows.filter((c) => c.active)))
      .catch(() => alive && setNote("אין חיבור לאינטרנט כרגע. נסו שוב בעוד רגע."));
    return () => {
      alive = false;
    };
  }, [open]);

  if (!open) return null;

  const choose = async (c: CommunityChoice) => {
    if (busy) return;
    if (c.id === current) return onClose();
    setBusy(true);
    try {
      if (paired) {
        if (!(await remoteUnlock(""))) {
          setNote("המסך הזה מחובר לבית הכנסת שלו, והעברה שלו נעשית בשלט עם הקוד של בית הכנסת.");
          setBusy(false);
          return;
        }
        await setDeviceCommunity(c.id);
      } else {
        rememberCommunity({ id: c.id, slug: c.slug, name: c.name });
      }
      window.location.reload();
    } catch {
      setNote("לא הצלחתי לעבור. נסו שוב בעוד רגע.");
      setBusy(false);
    }
  };

  return (
    <div className="tv-picker-backdrop" dir="rtl" onClick={onClose} data-testid="board-community-picker">
      <div className="tv-picker" onClick={(e) => e.stopPropagation()}>
        <div className="tv-picker-title">בתי הכנסת</div>
        {all === null && !note && <div className="tv-picker-note">טוען…</div>}
        {(all ?? []).map((c) => (
          <button
            key={c.id}
            type="button"
            className={`tv-picker-row${c.id === current ? " is-here" : ""}`}
            onClick={() => void choose(c)}
            aria-current={c.id === current || undefined}
          >
            <span>{c.name}</span>
            {c.id === current && <span className="tv-picker-here">✓</span>}
          </button>
        ))}
        {busy && <div className="tv-picker-note">עובר…</div>}
        {note && <div className="tv-picker-note">{note}</div>}
        <button type="button" className="tv-picker-close" onClick={onClose}>
          סגירה
        </button>
      </div>
    </div>
  );
}
