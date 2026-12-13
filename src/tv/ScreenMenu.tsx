/**
 * The menu a gabbai can reach from the remote, standing under the board.
 *
 * One system, several synagogues: until now which one a screen showed was
 * decided once, by an administrator typing a pairing code at a computer.
 * That is right for pairing and wrong for a hall - a screen that should
 * serve a different minyan this week meant finding somebody with a laptop.
 *
 * So the connection dot, which was only ever a light, becomes the way in.
 * Up or Down opens this; the dot takes a gold ring so it is obvious what was
 * reached; the arrows move, OK chooses and Back leaves. Nothing here is
 * reachable by accident: with the menu closed the arrows do exactly what
 * they always did, and the board on the wall is unchanged.
 *
 * The look sits here too: the sets this screen can wear, each a small
 * picture in a row (remoteLooks.ts) - the board as designed first. On that
 * row the side arrows move along the pictures and OK steps to the next;
 * either way the board wears it at once.
 */
import { useEffect, useRef, useState } from "react";

import { listCommunities, setDeviceCommunity, type CommunityChoice } from "./device";
import { LookThumb } from "./LookThumb";
import type { TvConfig } from "./config";
import { applyDesign } from "./designs";
import type { RemoteKit } from "./remoteKits";
import { canOpenBoxSettings, openBoxSettings } from "./apkUpdate";

export type MenuState = "closed" | "open";

interface Props {
  open: boolean;
  onClose: () => void;
  /** Which synagogue this screen is showing now, for the tick beside it. */
  currentCommunity: string | null;
  /**
   * Whether this really is a screen and may move itself.
   *
   * The same board opens in a browser for an administrator, where there is
   * no device and no secret, so choosing a synagogue would only produce a
   * failure. There it offers the look and says where the choice belongs.
   */
  canSwitch: boolean;
  /** The kits offered now (remoteKits.ts): the day's on a day of its own, the starred ones on an ordinary day. */
  kits: RemoteKit[];
  /** The kit worn now, by id, if it is one of them. */
  currentKit: string | null;
  /** The day of its own on now ("חנוכה"), or null: an ordinary day. */
  dayName: string | null;
  /** The board, for a kit with no picture of its own. */
  board: TvConfig;
  /** Wears the kit on every screen of the synagogue, with the code the menu was opened with. */
  onWear: (kit: RemoteKit, pin: string) => Promise<void>;
  /** Asks whether the code opens the menu ("" - whether one is needed at all). Absent: no code (the board in a browser). */
  unlock?: (pin: string) => Promise<boolean>;
  /** Overridden in tests; on the wall the board reloads onto the new synagogue. */
  reload?: () => void;
  /**
   * The screen is not paired to a synagogue yet: its pairing code ("" while it has none).
   * No synagogue - no code of one to open the menu with, and nothing to choose: the menu says how to pair it instead.
   */
  unpaired?: string | null;
}

type Row =
  | { kind: "community"; community: CommunityChoice }
  | { kind: "look" }
  /** The box's own settings (the Wi-Fi): the only way to them on a box that shows nothing but the board. */
  | { kind: "settings" }
  | { kind: "close" };

/** How long the second OK is waited for. */
const CONFIRM_MS = 8_000;
/** A second OK sooner than this is the remote repeating the first. */
const CONFIRM_MIN_MS = 600;

/**
 * The box's own code, for when the server cannot be asked (13.12.2026: "גם אם אין אינטרנט"). The same six
 * digits the app asks for after Back five times (android-tv CodeGate.java).
 */
export const OFFLINE_CODE = "543211";

export function ScreenMenu({
  open,
  onClose,
  currentCommunity,
  canSwitch,
  kits,
  currentKit,
  dayName,
  board,
  onWear,
  unlock,
  reload,
  unpaired = null,
}: Props) {
  /**
   * The synagogue's code, before anything in the menu can be reached: whoever
   * holds the remote could otherwise move the screen to another synagogue, or
   * change the kit of every screen in the building. Four digits, set by the
   * gabbai in the editor; the arrows change a digit and move between them.
   * No code set - the menu opens as it always did.
   */
  const [lock, setLock] = useState<"checking" | "pin" | "open">("checking");
  const [digits, setDigits] = useState([0, 0, 0, 0]);
  const [at, setAt] = useState(0);
  const pinRef = useRef("");
  /**
   * No answer from the server: the box's own code (OFFLINE_CODE, six digits) is asked for instead, and checked
   * here on the screen - the same code the app checks after Back five times (CodeGate.java).
   */
  const [offline, setOffline] = useState(false);
  const offlineRef = useRef(false);
  offlineRef.current = offline;
  const last = digits.length - 1;
  /** The kit the arrows stand on, along the row of pictures. */
  const [kitAt, setKitAt] = useState(0);
  const [wearing, setWearing] = useState<string | null>(null);
  const [worn, setWorn] = useState<string | null>(null);
  const [communities, setCommunities] = useState<CommunityChoice[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  /**
   * The code screen's own message. It shared `error` with the list once, and the right code - clearing it -
   * wiped "no connection" too: the menu then waited for a list that was never coming, said "טוען…", and held
   * every arrow (seen on the emulator, 13.12.2026).
   */
  const [pinError, setPinError] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const [busy, setBusy] = useState(false);
  const liveIndex = useRef(0);
  liveIndex.current = index;
  /**
   * The same flag the key handler can actually see.
   *
   * `busy` in state is captured by the listener's closure and stays false
   * there however many times it is set, so a key that repeats - and the TV
   * remote's OK does repeat - sent the move twice. It showed up as the same
   * line twice in the screen's log, one second apart, on the real box.
   */
  const busyRef = useRef(false);
  /**
   * Moving the screen to another synagogue takes a second OK.
   *
   * One press used to move it: the synagogues stand above the theme in this
   * list, so somebody going down to "ערכת נושא" and pressing OK a row too
   * early moved the screen - and from then on it showed another shul's board,
   * and every change made to its own went nowhere. It happened at תורה
   * ואהבתה on 2.10.2026 (and before that at אהל אברהם). The first OK now asks;
   * a second one, a moment later, on the same row, moves. A held key (the
   * remote repeats it) is not a second press, and moving off the row cancels.
   */
  const [confirm, setConfirm] = useState<{ id: string; at: number } | null>(null);
  const confirmRef = useRef<{ id: string; at: number } | null>(null);
  confirmRef.current = confirm;
  useEffect(() => {
    if (!confirm) return;
    const t = window.setTimeout(() => setConfirm(null), CONFIRM_MS);
    return () => window.clearTimeout(t);
  }, [confirm]);
  /**
   * The rows as they are now, for a listener that was registered earlier.
   *
   * The synagogues are fetched when the menu opens, so for the first moment
   * the list is two rows - the theme and the close - and the arrows wrapped
   * around inside those two. Four presses moved one place, and when the
   * synagogues arrived that place was a synagogue rather than the row the
   * gabbai was aiming for: pressing OK then moved the screen to another shul
   * instead of changing the theme. Seen on the box, and it is exactly what
   * was reported - "I try to change the theme and it does not change".
   */
  const rowsRef = useRef<Row[]>([]);

  // Asked for when the menu opens rather than kept fresh in the background:
  // the list changes when a synagogue is added, which is rare, and a board
  // should not be talking to the server for a menu nobody has opened.
  useEffect(() => {
    if (!open || !canSwitch) return;
    let alive = true;
    setError(null);
    listCommunities()
      .then((rows) => {
        if (!alive) return;
        setCommunities(rows);
        // Start on the synagogue this screen already shows. Starting on the
        // first in the list meant a stray arrow and OK - somebody waking the
        // box, or looking for the board's own arrows - moved the screen to
        // another shul. It happened at אהל אברהם: its screen ended up
        // showing אושר של יהודי. From here a stray OK changes nothing.
        const here = rows.findIndex((r) => r.id === currentCommunity);
        if (here >= 0) setIndex(here);
      })
      .catch(() => alive && setError("אין חיבור - רשימת בתי הכנסת לא נטענה"));
    return () => {
      alive = false;
    };
  }, [open]);

  useEffect(() => {
    if (!open) return;
    setIndex(0);
    busyRef.current = false;
    setBusy(false);
    setConfirm(null);
    setDigits([0, 0, 0, 0]);
    setAt(0);
    setOffline(false);
    setPinError(null);
    setWearing(null);
    setWorn(null);
    pinRef.current = "";
    // Not paired: no synagogue whose code it could ask for - and choosing one is what such a screen needs.
    if (!unlock || unpaired !== null) {
      setLock("open");
      return;
    }
    setLock("checking");
    let alive = true;
    unlock("")
      .then((free) => alive && setLock(free ? "open" : "pin"))
      // No answer from the server (no internet): the synagogue's code cannot be checked, and a menu that stayed
      // locked left a box with no network and no way to its own Wi-Fi settings (the Xiaomi box, 10.12.2026).
      // The box's own code opens it then, checked on the screen (13.12.2026).
      .catch(() => {
        if (!alive) return;
        setOffline(true);
        setDigits(Array(OFFLINE_CODE.length).fill(0));
        setLock("pin");
      });
    return () => {
      alive = false;
    };
  }, [open]);

  // On the kits' row, start on the kit worn now.
  useEffect(() => {
    if (!open) return;
    setKitAt(Math.max(0, kits.findIndex((k) => k.id === currentKit)));
  }, [open, kits.length, currentKit]);

  const rows: Row[] = [
    ...(canSwitch ? communities ?? [] : []).map((community) => ({ kind: "community" as const, community })),
    // The kits are worn on the synagogue's screens: not from a screen that belongs to none yet.
    ...(unpaired === null ? [{ kind: "look" as const }] : []),
    ...(canOpenBoxSettings() ? [{ kind: "settings" as const }] : []),
    // A way out that needs nothing but the arrows and OK.
    //
    // The obvious way out is Back, and on this hardware Back never reaches
    // the page at all: Android hands it to the app, and the app can only act
    // on it through a Capacitor plugin the installed APK does not have -
    // measured on the box, where every call answers '"App" plugin is not
    // implemented on android'. A menu that can only be left by a button that
    // does nothing is a trap, and this is signage on a wall.
    { kind: "close" as const },
  ];

  rowsRef.current = rows;
  /** The synagogues have been asked for and have not come back yet. */
  const loading = canSwitch && communities === null && !error;

  /** Along the row of pictures. */
  const step = (delta: number) => setKitAt((i) => (i + delta + kits.length) % Math.max(1, kits.length));
  /** The kit the arrows stand on, on every screen of the synagogue. */
  const wear = () => {
    const chosen = kits[kitAt];
    if (!chosen || busyRef.current) return;
    if (chosen.id === currentKit) {
      onClose();
      return;
    }
    busyRef.current = true;
    setWearing(chosen.id);
    setError(null);
    onWear(chosen, pinRef.current)
      .then(() => {
        setWorn(chosen.id);
        window.setTimeout(onClose, 1500);
      })
      .catch(() => setError("לא הצלחתי להחליף את הערכה. נסו שוב בעוד רגע."))
      .finally(() => {
        busyRef.current = false;
        setWearing(null);
      });
  };
  /** The code as entered, checked; right - the menu opens. */
  const tryPin = (d: number[]) => {
    if (!unlock || busyRef.current) return;
    const pin = d.join("");
    if (offlineRef.current) {
      if (pin === OFFLINE_CODE) {
        setPinError(null);
        setLock("open");
      } else {
        setPinError("הקוד שגוי");
        setDigits(Array(OFFLINE_CODE.length).fill(0));
        setAt(0);
      }
      return;
    }
    busyRef.current = true;
    unlock(pin)
      .then((ok) => {
        if (ok) {
          pinRef.current = pin;
          setPinError(null);
          setLock("open");
        } else {
          setPinError("הקוד שגוי");
          setDigits([0, 0, 0, 0]);
          setAt(0);
        }
      })
      .catch(() => setPinError("אין חיבור - נסו שוב"))
      .finally(() => {
        busyRef.current = false;
      });
  };

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (lock !== "open") {
        if (["Escape", "Backspace", "GoBack"].includes(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
          onClose();
          return;
        }
        e.preventDefault();
        e.stopImmediatePropagation();
        if (lock !== "pin") return;
        const digit = /^[0-9]$/.test(e.key) ? Number(e.key) : null;
        if (digit !== null) {
          const d = digits.map((x, i) => (i === at ? digit : x));
          setDigits(d);
          if (at < last) setAt(at + 1);
          else tryPin(d);
          return;
        }
        switch (e.key) {
          case "ArrowUp":
            setDigits((d) => d.map((x, i) => (i === at ? (x + 1) % 10 : x)));
            break;
          case "ArrowDown":
            setDigits((d) => d.map((x, i) => (i === at ? (x + 9) % 10 : x)));
            break;
          // The digits read left to right, as numbers do.
          case "ArrowRight":
            setAt((a) => Math.min(last, a + 1));
            break;
          case "ArrowLeft":
            setAt((a) => Math.max(0, a - 1));
            break;
          case "Enter":
          case " ":
            if (e.repeat) break;
            if (at < last) setAt(at + 1);
            else tryPin(digits);
            break;
          default:
            break;
        }
        return;
      }
      // Nothing is worth pressing while the list is still arriving: the rows
      // are about to change under the press, and a key aimed at one of them
      // would land on another. It is a moment, and the menu says "טוען…".
      if (loading) {
        if (["ArrowUp", "ArrowDown", "Enter", " "].includes(e.key)) {
          e.preventDefault();
          e.stopImmediatePropagation();
        }
        return;
      }
      // The menu owns the remote while it is up, so the board underneath does
      // not also move a slide on the same press.
      const stop = () => {
        e.preventDefault();
        e.stopImmediatePropagation();
      };
      switch (e.key) {
        case "ArrowUp":
          stop();
          setConfirm(null);
          setIndex((i) => (i - 1 + rowsRef.current.length) % Math.max(1, rowsRef.current.length));
          break;
        case "ArrowDown":
          stop();
          setConfirm(null);
          setIndex((i) => (i + 1) % Math.max(1, rowsRef.current.length));
          break;
        case "Enter":
        case " ": {
          stop();
          const row = rowsRef.current[liveIndex.current];
          if (!row || busyRef.current) break;
          if (row.kind === "close") {
            onClose();
            break;
          }
          if (row.kind === "look") {
            if (!e.repeat) wear();
            break;
          }
          if (row.kind === "settings") {
            if (!e.repeat && openBoxSettings()) onClose();
            break;
          }
          if (row.community.id === currentCommunity) {
            onClose();
            break;
          }
          {
            const asked = confirmRef.current;
            const confirmed =
              asked?.id === row.community.id && !e.repeat && Date.now() - asked.at >= CONFIRM_MIN_MS;
            if (!confirmed) {
              if (!e.repeat && asked?.id !== row.community.id) setConfirm({ id: row.community.id, at: Date.now() });
              break;
            }
          }
          setConfirm(null);
          busyRef.current = true;
          setBusy(true);
          void setDeviceCommunity(row.community.id)
            .then(() => {
              // The move is written to the screen's log by the server, in the
              // same transaction that makes it - so it is not written again
              // from here. It was, and every move appeared twice in the log,
              // one second apart, which read as a double press.
              //
              // The board is built from this synagogue's data all the way
              // down - its minyanim, its design, its day's screen - so it
              // starts again rather than trying to swap them underneath.
              (reload ?? (() => window.location.reload()))();
            })
            .catch(() => {
              busyRef.current = false;
              setBusy(false);
              setError("לא הצלחתי להעביר את המסך. נסו שוב בעוד רגע.");
            });
          break;
        }
        // Along the row of pictures, on the look's row; RTL, so left is onward.
        case "ArrowLeft":
        case "ArrowRight": {
          if (rowsRef.current[liveIndex.current]?.kind !== "look") break;
          stop();
          step(e.key === "ArrowLeft" ? 1 : -1);
          break;
        }
        case "Escape":
        case "Backspace":
        case "GoBack":
          stop();
          onClose();
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [open, loading, rows.length, kits, kitAt, currentKit, currentCommunity, onClose, reload, lock, digits, at]);

  if (!open) return null;


  if (lock !== "open") {
    return (
      <div className="tv-menu" role="dialog" aria-label="קוד לתפריט" data-testid="screen-menu">
        <div className="tv-menu-card">
          <div className="tv-menu-title">{offline ? "אין אינטרנט · קוד הקופסה" : "קוד התפריט"}</div>
          {pinError && <div className="tv-menu-note is-error">{pinError}</div>}
          {lock === "checking" ? (
            <div className="tv-menu-note">טוען…</div>
          ) : (
            <div className="tv-menu-pin" dir="ltr" data-testid="screen-menu-pin">
              {digits.map((d, i) => (
                <span key={i} className={`tv-menu-pin-digit${i === at ? " is-active" : ""}`}>
                  {d}
                </span>
              ))}
            </div>
          )}
          <div className="tv-menu-hint">חיצים למעלה ולמטה משנים ספרה · לצדדים עוברים · OK בסוף · חזור לסגירה</div>
        </div>
      </div>
    );
  }

  const shown = kits[kitAt];

  return (
    <div className="tv-menu" role="dialog" aria-label="בחירת בית כנסת" data-testid="screen-menu">
      <div className="tv-menu-card">
        <div className="tv-menu-title">באיזה בית כנסת המסך הזה</div>
        {unpaired !== null && (
          <div className="tv-menu-note" data-testid="screen-menu-unpaired">
            המסך עוד לא מחובר לבית כנסת. הגבאי מחבר אותו באפליקציה: תצוגות ← מסכים מחוברים ← צימוד מסך חדש, עם הקוד{" "}
            <b dir="ltr">{unpaired.slice(0, 3)} {unpaired.slice(3)}</b>
          </div>
        )}

        {error && <div className="tv-menu-note is-error">{error}</div>}
        {confirm && (
          <div className="tv-menu-note is-confirm" role="alert" data-testid="screen-menu-confirm">
            {`להעביר את המסך הזה ל«${communities?.find((c) => c.id === confirm.id)?.name ?? ""}»? לחצו OK שוב כדי לאשר, או חץ כדי לבטל.`}
          </div>
        )}
        {canSwitch && !communities && !error && <div className="tv-menu-note">טוען…</div>}
        {!canSwitch && (
          <div className="tv-menu-note">בחירת בית כנסת נעשית מהמסך עצמו, עם השלט.</div>
        )}

        <ul className="tv-menu-list">
          {rows.map((row, i) => {
            const active = i === index;
            if (row.kind === "close") {
              return (
                <li key="close" className={`tv-menu-row is-close${active ? " is-active" : ""}`}>
                  <span>סגירה</span>
                </li>
              );
            }
            if (row.kind === "settings") {
              return (
                <li key="settings" className={`tv-menu-row${active ? " is-active" : ""}`} data-testid="screen-menu-settings">
                  <span>הגדרות המכשיר (רשת אלחוטית)</span>
                  <span className="tv-menu-value">הלוח חוזר לבד אחרי רבע שעה</span>
                </li>
              );
            }
            if (row.kind === "look") {
              return (
                <li key="look" className={`tv-menu-row is-look${active ? " is-active" : ""}`} data-testid="screen-menu-look">
                  <span className="tv-menu-look-head">
                    <span>{dayName ? `ערכה ל${dayName}` : "ערכה"}</span>
                    <span className="tv-menu-value">
                      {worn ? "הוחלפה בכל המסכים" : wearing ? "מחליף…" : shown ? (shown.id === currentKit ? `${shown.name} · עכשיו` : `${shown.name} · OK להחלפה`) : ""}
                    </span>
                  </span>
                  {kits.length === 0 ? (
                    <span className="tv-menu-note">{dayName ? "אין ערכות מוכנות ליום הזה" : "אין ערכות מועדפות - מסמנים אותן בעורך, בספרייה"}</span>
                  ) : (
                    <span className="tv-menu-looks">
                      {kits.map((k, i) => (
                        <span
                          key={k.id}
                          className={`tv-menu-look${i === kitAt ? " is-on" : ""}${k.id === currentKit ? " is-current" : ""}`}
                          aria-current={k.id === currentKit}
                        >
                          <span className="tv-menu-look-pic">
                            <KitPicture kit={k} board={board} />
                          </span>
                          <span className="tv-menu-look-name">{k.name}</span>
                        </span>
                      ))}
                    </span>
                  )}
                </li>
              );
            }
            const here = row.community.id === currentCommunity;
            return (
              <li
                key={row.community.id}
                className={`tv-menu-row${active ? " is-active" : ""}${here ? " is-here" : ""}`}
                aria-current={here}
              >
                <span>{row.community.name}</span>
                <span className="tv-menu-value">
                  {busy && active ? "מעביר…" : here ? "המסך הזה" : confirm?.id === row.community.id ? "OK שוב להעברה" : ""}
                </span>
              </li>
            );
          })}
        </ul>

        <div className="tv-menu-hint">חיצים לתנועה · OK לבחירה · בשורת הערכה: חיצים לצדדים בין התמונות, OK מחליף בכל המסכים</div>
      </div>
    </div>
  );
}

/** A kit's small picture, or - none made for it, or not found - the board drawn in its look. */
function KitPicture({ kit, board }: { kit: RemoteKit; board: TvConfig }) {
  const [failed, setFailed] = useState(false);
  if (kit.thumb && !failed) return <img src={kit.thumb} alt="" onError={() => setFailed(true)} />;
  return <LookThumb config={applyDesign(board, kit.design)} />;
}
