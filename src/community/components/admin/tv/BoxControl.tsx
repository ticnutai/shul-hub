/**
 * The box itself, from here (the gabbai of אפי קפיטל, 9.12.2026): the board
 * back on the screen, the box woken, restarted, what is on it now - and, for
 * whoever knows what to type, any command of the box's own command line.
 *
 * The board's ordinary buttons above ("טעינה מחדש", "צילום מסך") speak to the
 * board's page, and a page that is hidden behind another app, or on a box
 * that fell asleep, hears nothing. These are run by the app on the box
 * (tv_box_commands; the app's BoxShell), whatever is on its screen.
 *
 * It is the whole box, so only the platform's administrator sees it - the
 * server refuses anybody else - and a box answers only where this was turned
 * on at it once.
 */
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Eye, MonitorUp, Power, RotateCw, Terminal } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { confirmAction } from "@/components/ConfirmDialog";
import { useIsPlatformAdmin } from "@community/lib/useMyCommunities";
import { tvDb } from "./tvAdminData";

const APP = "com.ticnutai.bsr3synagogue.tv";

/** The ready-made commands: what the gabbai asks for, and what the box is told. */
export const BOX_ACTIONS = {
  board: { label: "החזרת הלוח למסך", command: `input keyevent KEYCODE_WAKEUP; am start -n ${APP}/.MainActivity`, done: "הלוח הוחזר למסך" },
  wake: { label: "הערת הקופסה", command: "input keyevent KEYCODE_WAKEUP", done: "הקופסה הוערה" },
  status: { label: "מה מוצג עכשיו", command: "dumpsys activity activities | grep -m1 topResumedActivity; dumpsys power | grep -m1 mWakefulness=", done: "" },
  restart: { label: "הפעלה מחדש של הקופסה", command: "reboot", done: "הקופסה מופעלת מחדש. היא תחזור בעוד כדקה." },
} as const;
export type BoxAction = keyof typeof BOX_ACTIONS;

export interface BoxCommandRow {
  id: number;
  command: string;
  status: "pending" | "running" | "done" | "failed" | "expired";
  exit_code: number | null;
  output: string | null;
  created_at: string;
  /** A pending command the box has not taken by then is expired - by the server, but only when a box asks next. */
  expires_at: string;
  /** When the box took it (null while pending). */
  started_at: string | null;
}

const COLUMNS = "id, command, status, exit_code, output, created_at, expires_at, started_at";

const STATUS_NAMES: Record<BoxCommandRow["status"], string> = {
  pending: "ממתין לקופסה",
  running: "הקופסה מבצעת",
  done: "בוצע",
  failed: "נכשל",
  expired: "הקופסה לא לקחה את הפקודה בזמן",
};

/** A command the box took and never answered is failed by the server after this long (tv_box_next). */
const NO_ANSWER_MS = 15 * 60_000;
const NO_ANSWER_HE = "לא חזרה תשובה מהקופסה";

/**
 * The status to show. The server ends a command left waiting, or taken and never answered, only when some
 * box asks for its next commands - so a box that is off keeps its last commands "waiting" or "running" for
 * good. Shown here as the server would end them, without writing it back.
 */
export function shownStatus(c: Pick<BoxCommandRow, "status" | "expires_at" | "started_at">, now: number): { status: BoxCommandRow["status"]; note: string } {
  const expires = Date.parse(c.expires_at ?? "");
  if (c.status === "pending" && Number.isFinite(expires) && expires < now) return { status: "expired", note: "" };
  const started = Date.parse(c.started_at ?? "");
  if (c.status === "running" && Number.isFinite(started) && now - started > NO_ANSWER_MS) return { status: "failed", note: NO_ANSWER_HE };
  return { status: c.status, note: "" };
}

/** What a ready-made command was, by its name here; another command, as it was typed. */
export function commandName(command: string): string {
  const known = (Object.keys(BOX_ACTIONS) as BoxAction[]).find((k) => BOX_ACTIONS[k].command === command);
  return known ? BOX_ACTIONS[known].label : command;
}

/** An app on the box, in the gabbai's words - as the box's own journal names it (BoxEvidence.appName). */
function appName(pkg: string): string {
  const p = pkg.toLowerCase();
  const has = (...parts: string[]) => parts.some((part) => p.includes(part));
  if (pkg === APP || has("bsr3synagogue")) return "הלוח";
  if (has("youtube")) return "אפליקציית הסרטונים";
  if (has("settings")) return "ההגדרות של הקופסה";
  if (has("vending")) return "החנות";
  if (has("tailscale")) return "אפליקציית הרשת הפרטית";
  if (has("dream", "screensaver", "backdrop")) return "שומר המסך";
  if (has("systemui", "permissioncontroller", "vpndialogs")) return "חלון של המערכת";
  if (has("netflix", "amazon", "disney")) return "אפליקציית סרטים";
  if (has("launcher", "tvlauncher", "leanback")) return "מסך הבית של הקופסה";
  return "אפליקציה אחרת";
}

/** "What is on the screen now", read from the box's answer, in the gabbai's words. */
export function describeStatus(output: string): string {
  const pkg = /([a-zA-Z0-9_.]+)\/[a-zA-Z0-9_.$]+/.exec(output)?.[1] ?? "";
  const asleep = /mWakefulness=(Asleep|Dozing)/.test(output);
  const what = pkg ? appName(pkg) : "לא ידוע";
  return asleep ? `הקופסה ישנה (המסך שלה כבוי). מאחור: ${what}` : `על המסך: ${what}`;
}

async function sendBoxCommand(deviceId: string, command: string): Promise<BoxCommandRow> {
  const { data, error } = await tvDb.from("tv_box_commands").insert({ device_id: deviceId, command }).select(COLUMNS).single();
  if (error) throw new Error(error.message);
  return data as BoxCommandRow;
}

/**
 * The command's row once the box has answered; on running out of time, the last row read (or null), so a
 * command the box took and is still running is not said as a box that did not answer.
 */
async function waitForBox(id: number, timeoutMs = 75_000): Promise<{ row: BoxCommandRow | null; timedOut: boolean }> {
  const started = Date.now();
  let last: BoxCommandRow | null = null;
  while (Date.now() - started < timeoutMs) {
    await new Promise((r) => setTimeout(r, 2500));
    const { data } = await tvDb.from("tv_box_commands").select(COLUMNS).eq("id", id).maybeSingle();
    const row = data as BoxCommandRow | null;
    if (!row) continue;
    if (row.status !== "pending" && row.status !== "running") return { row, timedOut: false };
    last = row;
  }
  return { row: last, timedOut: true };
}

export function BoxControl({ deviceId, deviceName }: { deviceId: string; deviceName: string }) {
  const admin = useIsPlatformAdmin();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [answer, setAnswer] = useState<{ title: string; text: string; ok: boolean } | null>(null);
  const [typed, setTyped] = useState("");
  const alive = useRef(true);
  useEffect(() => () => { alive.current = false; }, []);

  const history = useQuery({
    queryKey: ["tv-box-commands", deviceId],
    enabled: admin && open,
    queryFn: async () => {
      const { data, error } = await tvDb.from("tv_box_commands").select(COLUMNS).eq("device_id", deviceId).order("id", { ascending: false }).limit(8);
      if (error) throw new Error(error.message);
      return (data ?? []) as BoxCommandRow[];
    },
    // A command the box has not finished: its answer shows here when it comes, without reopening.
    refetchInterval: (query) =>
      query.state.data?.some((c) => {
        const { status } = shownStatus(c, Date.now());
        return status === "pending" || status === "running";
      })
        ? 5000
        : false,
  });

  if (!admin) return null;
  const now = Date.now();

  const run = async (key: string, title: string, command: string, done: string) => {
    setBusy(key);
    setAnswer(null);
    try {
      const sent = await sendBoxCommand(deviceId, command);
      // A box that is restarting says "sent" first and nothing after: not waited for.
      const { row: result, timedOut } = await waitForBox(sent.id);
      if (!alive.current) return;
      if (timedOut && result?.status === "running") {
        // The box took it, so it is up, online and listening: it has only not finished (or runs one before it).
        setAnswer({ title, ok: false, text: "הקופסה קיבלה את הפקודה ועוד לא סיימה. התשובה תופיע ברשימת הפקודות האחרונות." });
      } else if (timedOut || !result) {
        setAnswer({ title, ok: false, text: "הקופסה לא ענתה. היא כבויה או ישנה, אין לה אינטרנט, או שהשליטה מכאן עוד לא הופעלה בה." });
      } else if (result.status === "done") {
        const text = key === "status" ? describeStatus(result.output ?? "") : done || (result.output ?? "").trim() || "בוצע";
        setAnswer({ title, ok: true, text });
        if (done) toast.success(`${deviceName}: ${done}`);
      } else {
        setAnswer({ title, ok: false, text: `${STATUS_NAMES[result.status]}${result.output ? `\n${result.output.trim()}` : ""}` });
      }
    } catch (e) {
      if (alive.current) setAnswer({ title, ok: false, text: e instanceof Error ? `הפקודה לא נשלחה: ${e.message}` : "הפקודה לא נשלחה" });
    } finally {
      if (alive.current) setBusy(null);
      void qc.invalidateQueries({ queryKey: ["tv-box-commands", deviceId] });
    }
  };

  const act = (key: BoxAction) => run(key, BOX_ACTIONS[key].label, BOX_ACTIONS[key].command, BOX_ACTIONS[key].done);
  const restart = async () => {
    const ok = await confirmAction({
      title: `להפעיל מחדש את הקופסה של "${deviceName}"?`,
      description: "המסך יהיה כבוי כדקה, ואז הלוח יעלה לבד.",
      confirmLabel: "הפעלה מחדש",
    });
    if (ok) void act("restart");
  };

  return (
    <div className="space-y-2 border-t pt-3" data-testid={`box-control-${deviceId}`}>
      <button type="button" className="flex w-full items-center gap-2 text-right text-sm font-semibold" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        <Terminal className="size-4" aria-hidden />
        <span className="flex-1">שליטה בקופסה עצמה (מנהל המערכת בלבד)</span>
        <ChevronDown className={`size-4 transition ${open ? "rotate-180" : ""}`} aria-hidden />
      </button>
      {open && (
        <div className="space-y-3">
          <p className="text-xs text-muted-foreground">
            פועל גם כשהלוח מוסתר מאחורי אפליקציה אחרת. הקופסה לוקחת פקודה תוך כרבע דקה. קופסה כבויה, ישנה או בלי אינטרנט לא תענה.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => void act("board")} disabled={busy !== null}>
              <MonitorUp className="size-4" /> {busy === "board" ? "שולח…" : BOX_ACTIONS.board.label}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void act("status")} disabled={busy !== null}>
              <Eye className="size-4" /> {busy === "status" ? "בודק…" : BOX_ACTIONS.status.label}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void act("wake")} disabled={busy !== null}>
              <Power className="size-4" /> {busy === "wake" ? "שולח…" : BOX_ACTIONS.wake.label}
            </Button>
            <Button type="button" size="sm" variant="outline" onClick={() => void restart()} disabled={busy !== null}>
              <RotateCw className="size-4" /> {busy === "restart" ? "שולח…" : BOX_ACTIONS.restart.label}
            </Button>
          </div>

          {busy && <p className="text-sm" role="status">ממתין לתשובה מהקופסה…</p>}
          {answer && (
            <div role="status" data-testid="box-answer" className={`rounded-lg border p-2 text-sm ${answer.ok ? "border-emerald-300 bg-emerald-50 dark:border-emerald-900 dark:bg-emerald-950" : "border-red-300 bg-red-50 dark:border-red-900 dark:bg-red-950"}`}>
              <b>{answer.title}:</b> <span className="whitespace-pre-wrap break-words">{answer.text}</span>
            </div>
          )}

          <details className="rounded-lg border p-2">
            <summary className="cursor-pointer text-xs font-medium">פקודה חופשית (למי שיודע מה לכתוב)</summary>
            <form
              className="mt-2 flex gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                const command = typed.trim();
                if (command) void run("typed", command, command, "");
              }}
            >
              <Input dir="ltr" className="h-9 font-mono text-xs" value={typed} maxLength={4000} placeholder="pm list packages -d" aria-label="פקודה לקופסה" onChange={(e) => setTyped(e.target.value)} />
              <Button type="submit" size="sm" variant="outline" disabled={busy !== null || !typed.trim()}>שליחה</Button>
            </form>
          </details>

          {(history.data?.length ?? 0) > 0 && (
            <div className="space-y-1" data-testid="box-history">
              <div className="text-xs font-medium">הפקודות האחרונות</div>
              <ul className="space-y-1 text-xs">
                {history.data!.map((c) => {
                  const shown = shownStatus(c, now);
                  return (
                    <li key={c.id} className="flex flex-wrap items-baseline gap-x-2 rounded border px-2 py-1">
                      <span className="text-muted-foreground">{new Date(c.created_at).toLocaleString("he-IL", { day: "numeric", month: "numeric", hour: "2-digit", minute: "2-digit" })}</span>
                      <span className="min-w-0 flex-1 truncate" dir="auto">{commandName(c.command)}</span>
                      <span className={shown.status === "done" ? "text-emerald-700 dark:text-emerald-400" : shown.status === "failed" || shown.status === "expired" ? "text-red-700 dark:text-red-400" : ""}>
                        {STATUS_NAMES[shown.status]}
                        {shown.note ? `: ${shown.note}` : ""}
                      </span>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
