import { useEffect, useMemo, useState } from "react";
import { Hint } from "@/components/InfoTip";
import { toast } from "sonner";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import {
  Camera,
  Link2,
  Megaphone,
  MonitorSmartphone,
  Pause,
  Pencil,
  Play,
  Download,
  RefreshCw,
  ScanEye,
  SkipBack,
  SkipForward,
  Trash2,
} from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { confirmAction } from "@/components/ConfirmDialog";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { InputOTP, InputOTPGroup, InputOTPSeparator, InputOTPSlot } from "@/components/ui/input-otp";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useNow } from "@community/lib/realtime";
import { useCommunityId } from "@community/lib/community";
import { remoteLooks } from "@/tv/remoteLooks";
import { LookThumb } from "@/tv/LookThumb";
import { configForDevice, DEFAULT_TV_CONFIG } from "@/tv/config";
import { boardConfig } from "@/tv/boardConfig";
import { useSettings } from "@community/lib/data";
import { formatDuration } from "@/tv/device";
import { SlideStrip, TvPreview } from "./TvPreview";
import { BoxControl } from "./BoxControl";
import { distinctIndex, distinctSlides, useTvSlides } from "./tvPreviewData";
import {
  deleteDevice,
  deviceHealth,
  renameDevice,
  requestSnapshot,
  sendCommand,
  tvDb,
  useClaimDevice,
  useTvConfig,
  boxIdentity,
  useTvBoxSeen,
  useTvDevices,
  type TvCommandName,
  type TvDevice,
} from "./tvAdminData";

/**
 * Paired screens: status, a live mirror of what each one shows, and a remote.
 *
 * The mirror is not a video feed: the TV reports which slide it is on (on
 * every change, and in its heartbeat) and the site renders that slide with
 * the same component. It updates within about a second and costs almost no
 * bandwidth. "צילום מסך אמיתי" fetches an actual picture from the TV when
 * the mirror is not enough (e.g. to check a background image or glare).
 */

export function TvDevicesPanel() {
  const devices = useTvDevices();
  const now = useNow(5000).getTime();
  const approved = (devices.data ?? []).filter((d) => d.approved);
  const pending = (devices.data ?? []).filter((d) => !d.approved);
  const queryClient = useQueryClient();

  return (
    <div className="space-y-5">
      <PairCard />
      <RemotePinCard />
      <WifiRescueCard />

      {devices.isLoading && <p className="text-center text-muted-foreground">טוען מסכים…</p>}
      {devices.error && <p className="text-center text-destructive">טעינת רשימת המסכים נכשלה.</p>}

      {!devices.isLoading && approved.length === 0 && (
        <div className="rounded-xl border border-dashed p-8 text-center text-muted-foreground">
          <MonitorSmartphone className="mx-auto mb-2 size-8" />
          עדיין אין מסכים מצומדים. התקינו את אפליקציית הלוח על הטלוויזיה, והזינו כאן את הקוד שמופיע בפינת המסך.
        </div>
      )}

      {approved.map((d) => (
        <DeviceCard key={d.id} device={d} now={now} />
      ))}

      {pending.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <span>
            {pending.length} מסכים ממתינים לצימוד (מוצגים בהם קודים). מסך שלא צומד ולא נראה שבוע נמחק אוטומטית.
          </span>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 text-xs"
            title="מוחק רק מסכים שלא צומדו. מסך אמיתי שנמחק יקבל קוד חדש בהפעלה הבאה."
            onClick={async () => {
              const ok = await confirmAction({
                title: `לנקות ${pending.length === 1 ? "מסך אחד שלא צומד" : `${pending.length} מסכים שלא צומדו`}?`,
                description: "נמחקים רק מסכים שלא צומדו. מסך אמיתי שנמחק יציג קוד צימוד חדש בהפעלה הבאה.",
                confirmLabel: "ניקוי",
              });
              if (!ok) return;
              try {
                for (const d of pending) await deleteDevice(d.id);
                await queryClient.invalidateQueries({ queryKey: ["tv_devices"] });
                toast.success(`נוקו ${pending.length} מסכים שלא צומדו`);
              } catch {
                toast.error("הניקוי נכשל");
              }
            }}
          >
            ניקוי מסכים לא מצומדים
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The code that opens the remote's menu on the screens (ScreenMenu): without
 * it, whoever holds the remote could move a screen to another synagogue or
 * change the kit of every screen. Four digits, kept as a digest
 * (tv_set_remote_pin); none set - the menu opens without one.
 */
function RemotePinCard() {
  const community = useCommunityId();
  const [pin, setPin] = useState("");
  const isSet = useQuery({
    queryKey: ["tv_remote_pin_set", community],
    enabled: Boolean(community),
    queryFn: async () => {
      const { data, error } = await tvDb.rpc("tv_remote_pin_set", { p_community: community });
      if (error) throw error;
      return Boolean(data);
    },
  });
  const save = async (value: string | null) => {
    const { error } = await tvDb.rpc("tv_set_remote_pin", { p_community: community, p_pin: value });
    if (error) return toast.error("שמירת הקוד נכשלה");
    setPin("");
    await isSet.refetch();
    toast.success(value ? "הקוד נשמר. מעכשיו תפריט השלט נפתח רק איתו." : "הקוד הוסר. תפריט השלט נפתח בלי קוד.");
  };
  return (
    <div className="space-y-2 rounded-xl border p-4" data-testid="remote-pin">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">קוד לתפריט השלט</span>
        <Badge variant={isSet.data ? "default" : "secondary"}>{isSet.data ? "נעול בקוד" : "פתוח בלי קוד"}</Badge>
      </div>
      <Hint>
        בתפריט שנפתח בחץ למטה בשלט מחליפים ערכה לכל המסכים, ואפשר גם להעביר מסך לבית כנסת אחר. עם קוד, רק מי שיודע אותו נכנס.
      </Hint>
      <div className="flex flex-wrap items-center gap-2" dir="ltr">
        <InputOTP maxLength={4} value={pin} onChange={(v) => setPin(v.replace(/\D/g, ""))} aria-label="קוד של ארבע ספרות">
          <InputOTPGroup>
            {[0, 1, 2, 3].map((i) => (
              <InputOTPSlot key={i} index={i} />
            ))}
          </InputOTPGroup>
        </InputOTP>
        <Button type="button" size="sm" disabled={pin.length !== 4 || !community} onClick={() => void save(pin)}>
          {isSet.data ? "החלפת הקוד" : "שמירת הקוד"}
        </Button>
        {isSet.data && (
          <Button type="button" size="sm" variant="ghost" onClick={() => void save(null)}>
            הסרת הקוד
          </Button>
        )}
      </div>
    </div>
  );
}

type KeptWifi = { ssid: string; has_password: boolean; updated_at: string };

/**
 * The synagogue's Wi-Fi, kept for its boxes (tv_set_wifi): each box gets it with its beat and, should it
 * lose its saved network, adds it back by itself (the app's NetRescue, 1.57+). The password is never
 * shown again here - only the boxes read it.
 */
function WifiRescueCard() {
  const community = useCommunityId();
  const [ssid, setSsid] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const list = useQuery({
    queryKey: ["tv_wifi_list", community],
    enabled: Boolean(community),
    queryFn: async () => {
      const { data, error } = await tvDb.rpc("tv_wifi_list", { p_community: community });
      if (error) throw error;
      return (data ?? []) as KeptWifi[];
    },
  });
  const name = ssid.trim();
  const passwordOk = password === "" || (password.length >= 8 && password.length <= 63);
  const save = async () => {
    setBusy(true);
    const { error } = await tvDb.rpc("tv_set_wifi", { p_community: community, p_ssid: name, p_password: password });
    setBusy(false);
    if (error) {
      return toast.error(
        /too many/.test(error.message) ? "אפשר לשמור עד 5 רשתות" : /password/.test(error.message) ? "הסיסמה צריכה להיות בין 8 ל-63 תווים" : "שמירת הרשת נכשלה",
      );
    }
    setSsid("");
    setPassword("");
    await list.refetch();
    toast.success(`הרשת "${name}" נשמרה. המסכים יקבלו אותה בדקות הקרובות.`);
  };
  const remove = async (net: string) => {
    const ok = await confirmAction({
      title: `להסיר את הרשת "${net}" מהגיבוי?`,
      description: "המסכים לא יחזירו אותה יותר לבד אם יאבדו אותה. החיבור הנוכחי שלהם לא משתנה.",
      confirmLabel: "הסרה",
    });
    if (!ok) return;
    const { error } = await tvDb.rpc("tv_delete_wifi", { p_community: community, p_ssid: net });
    if (error) return toast.error("ההסרה נכשלה");
    await list.refetch();
  };
  const kept = list.data ?? [];
  return (
    <div className="space-y-2 rounded-xl border p-4" data-testid="wifi-rescue">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">הרשת האלחוטית של בית הכנסת</span>
        <Badge variant={kept.length ? "default" : "secondary"}>{kept.length ? "שמורה לגיבוי" : "לא שמורה"}</Badge>
      </div>
      <Hint>
        שומרים כאן פעם אחת את שם הרשת והסיסמה. כל מסך מקבל אותם ושומר עותק אצלו, ואם הוא יאבד את הרשת הוא יתחבר אליה שוב לבד - בלי
        שלט ובלי שמישהו יגיע. אחרי השמירה הסיסמה לא מוצגת כאן שוב.
      </Hint>
      {kept.length > 0 && (
        <ul className="space-y-1">
          {kept.map((w) => (
            <li key={w.ssid} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="font-medium" dir="auto">
                {w.ssid}
              </span>
              <span className="text-muted-foreground">{w.has_password ? "עם סיסמה" : "רשת פתוחה"}</span>
              <Button type="button" size="sm" variant="ghost" onClick={() => void remove(w.ssid)}>
                הסרה
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Input
          className="w-48"
          dir="auto"
          placeholder="שם הרשת"
          aria-label="שם הרשת"
          value={ssid}
          maxLength={32}
          onChange={(e) => setSsid(e.target.value)}
        />
        <Input
          className="w-48"
          dir="ltr"
          type="password"
          autoComplete="new-password"
          placeholder="סיסמה"
          aria-label="סיסמת הרשת"
          value={password}
          maxLength={63}
          onChange={(e) => setPassword(e.target.value)}
        />
        <Button type="button" size="sm" disabled={!name || !passwordOk || busy || !community} onClick={() => void save()}>
          שמירת הרשת
        </Button>
      </div>
      {!passwordOk && <p className="text-sm text-destructive">הסיסמה צריכה להיות לפחות 8 תווים (או ריקה, לרשת פתוחה).</p>}
    </div>
  );
}

function PairCard() {
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const claim = useClaimDevice();
  const submit = async () => {
    try {
      const d = await claim.mutateAsync({ code, name: name.trim() || "מסך בית הכנסת" });
      toast.success(`"${d.name}" צומד. שמו מוצג עכשיו על המסך לאישור.`);
      setCode("");
      setName("");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "הצימוד נכשל");
    }
  };
  return (
    <section className="rounded-xl border bg-card p-4 shadow-sm">
      <h3 className="flex items-center gap-2 text-base font-semibold">
        <Link2 className="size-4" /> צימוד מסך חדש
      </h3>
      <Hint className="mt-0.5">
        בטלוויזיה מופיע בפינה קוד בן 6 ספרות. הקוד מבטיח שרק מסך שאתם רואים מולכם יתחבר למערכת.
      </Hint>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <div dir="ltr">
          <InputOTP maxLength={6} value={code} onChange={setCode} inputMode="numeric" pattern="^[0-9]*$" aria-label="קוד צימוד">
            <InputOTPGroup>
              <InputOTPSlot index={0} />
              <InputOTPSlot index={1} />
              <InputOTPSlot index={2} />
            </InputOTPGroup>
            <InputOTPSeparator />
            <InputOTPGroup>
              <InputOTPSlot index={3} />
              <InputOTPSlot index={4} />
              <InputOTPSlot index={5} />
            </InputOTPGroup>
          </InputOTP>
        </div>
        <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="שם המסך, למשל: אולם ראשי" className="w-56" />
        <Button type="button" onClick={submit} disabled={code.length !== 6 || claim.isPending}>
          {claim.isPending ? "מצמד…" : "צימוד מסך"}
        </Button>
      </div>
    </section>
  );
}

function DeviceCard({ device, now }: { device: TvDevice; now: number }) {
  const health = deviceHealth(device, now);
  // Which box this is (app 1.56+, BoxId): its serial number, its own name, Android's id for it.
  const boxSeen = useTvBoxSeen();
  const boxId = boxIdentity(boxSeen.data?.[device.id]?.state ?? null);
  const s = device.state ?? {};
  const saved = useTvConfig();
  const baseConfig = saved.data?.config;
  // The sets this screen can wear from its remote, drawn on the TV's own board.
  const looks = useMemo(() => (baseConfig ? remoteLooks(configForDevice(baseConfig, "tv")) : []), [baseConfig]);

  const { data: settings } = useSettings();
  // What the TV is actually rendering, resolved exactly as the TV resolves it
  // (boardConfig.ts): its own screen settings, the day's look, and a theme
  // chosen from its remote. It used to be the saved board with only the
  // theme swapped, which is how אהל אברהם's light-blue wall appeared here as
  // a dark board with two logos.
  const minute = Math.floor(now / 60_000);
  const mirrorConfig = useMemo(
    () =>
      baseConfig
        ? boardConfig(baseConfig, {
            deviceClass: "tv",
            lookOverride: s.themeOverride ?? null,
            now: new Date(minute * 60_000),
            settings,
          })
        : null,
    [baseConfig, s.themeOverride, minute, settings],
  );
  // Until the saved config arrives, build from the defaults rather than an
  // empty object (buildSlides reads config.slides).
  const board = useTvSlides(mirrorConfig ?? DEFAULT_TV_CONFIG);
  // A page just picked: shown at once, "עובר…" until the screen reports it (or 10 seconds pass).
  const [pending, setPending] = useState<{ id: string; at: number } | null>(null);
  const waiting = pending && pending.id !== s.slideId && Date.now() - pending.at < 10_000 ? pending : null;
  const index = Math.max(0, board.slides.findIndex((x) => x.id === (waiting?.id ?? s.slideId)));
  const [hold, setHold] = useState(true);
  // On a board of parts, only the slides that look different: the board, and each occasion's screen.
  const entries = useMemo(() => distinctSlides(board.slides, mirrorConfig ?? DEFAULT_TV_CONFIG), [board.slides, mirrorConfig]);
  // As the TV draws the slide it is on: an occasion's own screen in its design (TvApp's drawConfig).
  const shownId = board.slides[index]?.id ?? null;
  const occasionSlideId = shownId?.startsWith("occasion:") ? shownId : null;
  const drawConfig = useMemo(
    () =>
      baseConfig && occasionSlideId
        ? boardConfig(baseConfig, {
            deviceClass: "tv",
            lookOverride: s.themeOverride ?? null,
            now: new Date(minute * 60_000),
            settings,
            slideId: occasionSlideId,
          })
        : mirrorConfig,
    [baseConfig, occasionSlideId, s.themeOverride, minute, settings, mirrorConfig],
  );
  const clock = useNow(1000).getTime();
  const progress = s.paused
    ? (s.elapsedMs ?? 0) / ((s.slideSeconds ?? 20) * 1000)
    : s.slideStartedAt
      ? (clock - s.slideStartedAt) / ((s.slideSeconds ?? 20) * 1000)
      : 0;

  // The app published on the website, to say which boxes are behind it.
  const published = useQuery({
    queryKey: ["tv-app-version"],
    queryFn: async () => {
      const r = await fetch(`/tv-version.json?t=${Date.now()}`, { cache: "no-store" });
      return r.ok ? ((await r.json()) as { versionCode: number; versionName: string }) : null;
    },
    staleTime: 10 * 60_000,
  });
  const behind = Boolean(published.data && s.app && s.app.code < published.data.versionCode);

  const [busy, setBusy] = useState<string | null>(null);
  const run = async (label: string, command: TvCommandName, payload?: Record<string, unknown>) => {
    setBusy(label);
    try {
      await sendCommand(device.id, command, payload);
      if (!health.online) toast.warning("המסך מנותק כרגע - הפקודה תבוצע רק אם יתחבר בדקה וחצי הקרובות.");
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "שליחת הפקודה נכשלה");
    } finally {
      setBusy(null);
    }
  };

  const [snapshot, setSnapshot] = useState<{ image: string; capturedAt: string } | null>(null);
  const takeSnapshot = async () => {
    setBusy("snapshot");
    try {
      setSnapshot(await requestSnapshot(device.id));
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "הצילום נכשל");
    } finally {
      setBusy(null);
    }
  };

  const [message, setMessage] = useState("");
  const [messageSeconds, setMessageSeconds] = useState(30);

  return (
    <article className="rounded-xl border bg-card shadow-sm">
      <header className="flex flex-wrap items-center gap-3 border-b p-4">
        <span className={`size-3 rounded-full ${health.online ? "bg-emerald-500" : "bg-red-500 animate-pulse"}`} aria-hidden />
        <DeviceName device={device} />
        {health.online ? (
          <Badge variant="secondary">מחובר</Badge>
        ) : (
          <Badge variant="destructive">
            מנותק{health.silentMs ? ` כבר ${formatDuration(health.silentMs)}` : ""}
          </Badge>
        )}
        {s.paused && <Badge variant="outline"><Pause className="me-1 size-3" aria-hidden /> הסבב עצור</Badge>}
        {s.themeOverride && looks.some((l) => l.id === s.themeOverride) && (
          <Badge variant="outline">ערכה שנבחרה למסך: {looks.find((l) => l.id === s.themeOverride)?.name}</Badge>
        )}
        {/* What the box itself measured (screenHealth.ts): text the TV enlarged, and what does not fit. */}
        {s.app ? (
          <Badge
            variant={behind ? "destructive" : "outline"}
            title={
              s.app.silent
                ? s.app.canInstall
                  ? "מתעדכנת לבד בלילה (02:00-05:00)"
                  : "תתעדכן לבד אחרי אישור חד-פעמי של 'התקנת אפליקציות' במסך (בכפתור האישור שבאמצע השלט)"
                : "העדכון מוצע על המסך ומותקן בלחיצה על כפתור האישור שבאמצע השלט"
            }
          >
            אפליקציה {s.app.version}
            {behind ? ` · יש ${published.data?.versionName}` : ""}
            {s.app.silent ? (s.app.canInstall ? " · עדכון שקט" : " · ממתין לאישור התקנה") : ""}
          </Badge>
        ) : (
          published.data && (
            <Badge variant="outline" title="התקנה חד-פעמית: בטלוויזיה פותחים את אפליקציית ההורדות ומקלידים את הכתובת shul-hub.lovable.app/tv.apk">
              אפליקציה ישנה · לעדכון ידני פעם אחת
            </Badge>
          )
        )}
        {boxId && (
          <Badge
            variant="outline"
            title={[
              boxId.serial ? `המספר הסידורי של הקופסה (מודפס על המדבקה שמתחתיה): ${boxId.serial}` : "המספר הסידורי עוד לא נקרא (נקרא רק בקופסה שבה הופעלו הפקודות מהשרת)",
              boxId.name ? `השם של הקופסה עצמה: ${boxId.name}` : "",
              boxId.androidId ? `מזהה הקופסה באפליקציה: ${boxId.androidId}` : "",
            ].filter(Boolean).join("\n")}
          >
            {boxId.serial ? `מספר סידורי ${boxId.serial}` : `מזהה קופסה ${boxId.androidId.slice(0, 6)}`}
            {boxId.name && boxId.name !== device.name ? ` · בקופסה: ${boxId.name}` : ""}
          </Badge>
        )}
        {typeof s.textBoost === "number" && Math.abs(s.textBoost - 1) >= 0.05 && (
          <Badge variant="outline" title="הטלוויזיה מגדילה או מקטינה את הטקסט בעצמה (הגדרת גודל הגופן של אנדרואיד)">
            טקסט ×{s.textBoost.toFixed(2)} מהטלוויזיה · מתוקן אוטומטית
          </Badge>
        )}
        {Array.isArray(s.clipped) && s.clipped.length > 0 && (
          <Badge variant="destructive" title="נמדד על המסך עצמו, בשקופית שמוצגת עכשיו">
            לא נכנס: {s.clipped.join(", ")}
          </Badge>
        )}
        <span className="ms-auto text-xs text-muted-foreground">
          {device.app_version ? `גרסה ${device.app_version}` : ""}
          {s.screen ? ` · ${s.screen.split("@")[0]}` : ""}
          {health.lastSeen ? ` · דיווח אחרון ${health.lastSeen.toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" })}` : ""}
        </span>
      </header>

      <div className="grid gap-4 p-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
        <div className="space-y-2">
          <div className="text-sm font-medium">מה מוצג עכשיו על המסך</div>
          {mirrorConfig ? (
            <div className={health.online ? "" : "opacity-50 grayscale"}>
              <TvPreview
                {...board}
                config={drawConfig}
                index={index}
                paused={Boolean(s.paused)}
                progress={progress}
                cycle={s.cycle ?? 0}
                label={`שיקוף חי של ${device.name}`}
              />
            </div>
          ) : (
            <div className="aspect-video animate-pulse rounded-xl bg-muted" />
          )}
          {!health.online && (
            <p className="text-xs text-destructive">
              המסך מנותק. השיקוף מציג את המצב האחרון שדווח. פרטים ביומן.
            </p>
          )}
          <SlideStrip
            slides={board.slides}
            entries={entries}
            index={distinctIndex(board.slides, entries, index)}
            onPick={(i) => {
              const slideId = board.slides[i]?.id;
              if (!slideId) return;
              setPending({ id: slideId, at: Date.now() });
              void run("goto", "goto", { slideId, hold });
            }}
          />
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {waiting ? "עובר… ממתין שהמסך יאשר" : "לחיצה על שקופית מעבירה את המסך אליה."}
            </span>
            <label className="flex items-center gap-2">
              <Switch checked={hold} onCheckedChange={setHold} aria-label="להישאר על השקופית שנבחרה" />
              {hold ? "נשאר עליה עד \"המשך סבב\"" : "קופץ אליה וממשיך להתחלף"}
            </label>
          </div>
        </div>

        <div className="space-y-4">
          <div>
            <div className="mb-2 text-sm font-medium">שלט רחוק</div>
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => run("prev", "prev")} disabled={busy !== null}>
                <SkipForward className="size-4" /> הקודם
              </Button>
              {s.paused ? (
                <Button type="button" size="sm" onClick={() => run("resume", "resume")} disabled={busy !== null}>
                  <Play className="size-4" /> המשך סבב
                </Button>
              ) : (
                <Button type="button" variant="outline" size="sm" onClick={() => run("pause", "pause")} disabled={busy !== null}>
                  <Pause className="size-4" /> עצירת הסבב
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" onClick={() => run("next", "next")} disabled={busy !== null}>
                הבא <SkipBack className="size-4" />
              </Button>
            </div>
          </div>

          {/* The sets this screen can wear, as on its remote's menu: the board as designed first. */}
          <div className="space-y-1.5" role="group" aria-label="ערכה במסך הזה" data-testid={`device-looks-${device.id}`}>
            <div className="text-sm font-medium">ערכה במסך הזה</div>
            <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
              {looks.map((l) => {
                const on = (s.themeOverride ?? null) === l.id || (!l.id && !looks.some((x) => x.id === s.themeOverride));
                return (
                  <button
                    key={l.id ?? "board"}
                    type="button"
                    aria-pressed={on}
                    disabled={busy !== null}
                    onClick={() => run("theme", "theme", { theme: l.id })}
                    className={`overflow-hidden rounded-md border text-right transition ${on ? "ring-2 ring-primary ring-offset-1" : "hover:border-primary/50"}`}
                  >
                    <span className="block aspect-[16/10]">
                      <LookThumb config={l.config} />
                    </span>
                    <span className="block truncate px-1.5 py-1 text-[11px]">{l.name}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="space-y-2">
            <div className="text-sm font-medium">הודעה על המסך</div>
            <Textarea
              value={message}
              maxLength={400}
              rows={2}
              onChange={(e) => setMessage(e.target.value)}
              placeholder="למשל: תפילת מנחה תתחיל היום באיחור של 10 דקות"
            />
            <div className="flex items-center gap-2">
              <select
                aria-label="משך הצגת ההודעה"
                value={messageSeconds}
                onChange={(e) => setMessageSeconds(Number(e.target.value))}
                className="h-9 rounded-md border bg-background px-2 text-sm"
              >
                {[15, 30, 60, 120, 300].map((sec) => (
                  <option key={sec} value={sec}>
                    {sec < 60 ? `${sec} שניות` : `${sec / 60} דקות`}
                  </option>
                ))}
              </select>
              <Button
                type="button"
                size="sm"
                disabled={!message.trim() || busy !== null}
                onClick={async () => {
                  await run("message", "message", { text: message.trim(), seconds: messageSeconds });
                  setMessage("");
                }}
              >
                <Megaphone className="size-4" /> הצגה על המסך
              </Button>
            </div>
          </div>

          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button type="button" variant="outline" size="sm" onClick={takeSnapshot} disabled={busy !== null}>
              <Camera className="size-4" /> {busy === "snapshot" ? "מצלם…" : "צילום מסך אמיתי"}
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => run("identify", "identify")} disabled={busy !== null}>
              <ScanEye className="size-4" /> זיהוי מסך
            </Button>
            <Button type="button" variant="outline" size="sm" onClick={() => run("reload", "reload")} disabled={busy !== null}>
              <RefreshCw className="size-4" /> טעינה מחדש
            </Button>
            {/* The app on the box. From 1.38 on Android 12+ it updates itself at
                night; this does it now. Older apps take one install by hand
                (Downloader: shul-hub.lovable.app/tv.apk), after which they never need it again. */}
            {behind && s.app?.silent && (
              <Button type="button" variant="outline" size="sm" onClick={() => run("update", "update")} disabled={busy !== null}>
                <Download className="size-4" /> עדכון אפליקציה עכשיו ({published.data?.versionName})
              </Button>
            )}
            <RemoveDevice device={device} />
          </div>

          {snapshot && (
            <figure className="space-y-1">
              <img src={snapshot.image} alt={`צילום מסך של ${device.name}`} className="w-full rounded-lg border" />
              <figcaption className="text-xs text-muted-foreground">
                צולם ב-{new Date(snapshot.capturedAt).toLocaleTimeString("he-IL")}
              </figcaption>
            </figure>
          )}

          {/* The box itself - woken, restarted, the board back in front - for the platform's administrator (BoxControl). */}
          <BoxControl deviceId={device.id} deviceName={device.name} />
        </div>
      </div>
    </article>
  );
}

function DeviceName({ device }: { device: TvDevice }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(device.name);
  useEffect(() => setValue(device.name), [device.name]);
  if (!editing)
    return (
      <button type="button" className="flex items-center gap-1.5 font-semibold" onClick={() => setEditing(true)} aria-label="שינוי שם המסך">
        {device.name} <Pencil className="size-3.5 text-muted-foreground" />
      </button>
    );
  const save = async () => {
    try {
      if (value.trim() && value.trim() !== device.name) await renameDevice(device.id, value.trim());
      setEditing(false);
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "שינוי השם נכשל");
    }
  };
  return (
    <span className="flex items-center gap-1">
      <Input value={value} onChange={(e) => setValue(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void save()} className="h-8 w-48" autoFocus />
      <Button type="button" size="sm" onClick={save}>
        שמירה
      </Button>
    </span>
  );
}

function RemoveDevice({ device }: { device: TvDevice }) {
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="text-destructive">
          <Trash2 className="size-4" /> הסרה
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent dir="rtl" data-testid="confirm-dialog">
        <AlertDialogHeader>
          <AlertDialogTitle>להסיר את "{device.name}"?</AlertDialogTitle>
          <AlertDialogDescription>
            היומן של המסך יימחק. הטלוויזיה תמשיך להציג את הלוח ותציג קוד צימוד חדש, כך שאפשר לצמד אותה שוב.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>ביטול</AlertDialogCancel>
          <AlertDialogAction
            className={buttonVariants({ variant: "destructive" })}
            onClick={async () => {
              try {
                await deleteDevice(device.id);
                toast.success("המסך הוסר");
              } catch (error) {
                toast.error(error instanceof Error ? error.message : "ההסרה נכשלה");
              }
            }}
          >
            הסרה
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
