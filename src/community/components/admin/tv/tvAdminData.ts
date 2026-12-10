import { useEffect, useMemo } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { SupabaseClient } from "@supabase/supabase-js";
import { supabase as typedClient } from "@community/integrations/supabase/client";
import { normalizeTvConfig, type TvConfig } from "@/tv/config";
import { formatDuration, type OutageReason } from "@/tv/device";
import { prepareTvImage } from "./tvImage";
import { MAX_VIDEO_BYTES, VIDEO_TYPES } from "@/tv/media";
import { communityId } from "@/community/lib/community";
import { BOX_LOG_FILTER } from "./tvEventLabels";

/**
 * Admin-side access to the TV control center (tables from
 * 20260918160000_tv_control_center.sql). The tv_* tables are newer than the
 * generated Supabase types, which Lovable regenerates itself; an untyped
 * client keeps that file untouched.
 */
export const tvDb = typedClient as unknown as SupabaseClient;

/** 2.5 missed heartbeats (every 60 s) before a screen counts as disconnected. */
const OFFLINE_AFTER_MS = 150_000;

interface TvDeviceState {
  slideId?: string | null;
  slideKind?: string | null;
  slideIndex?: number;
  slideCount?: number;
  slideSeconds?: number;
  slideStartedAt?: number | null;
  elapsedMs?: number;
  slideIds?: string[];
  paused?: boolean;
  theme?: string;
  themeOverride?: string | null;
  cycle?: number;
  configUpdatedAt?: string | null;
  realtime?: string;
  stale?: boolean;
  version?: string;
  uptimeSec?: number;
  screen?: string;
  /** Drawn text size against laid-out size on the box (1 = as laid out). */
  textBoost?: number | null;
  /** The app on the box (1.37+): version, and whether it updates itself at night. */
  app?: { version: string; code: number; silent: boolean; canInstall: boolean; ready: string | null; error: string | null; result: string | null } | null;
  /** Panels whose content does not fit, on the slide showing now. */
  clipped?: string[];
}

export interface TvDevice {
  id: string;
  name: string;
  approved: boolean;
  approved_at: string | null;
  created_at: string;
  last_seen_at: string | null;
  last_boot_at: string | null;
  app_version: string | null;
  info: Record<string, unknown>;
  state: TvDeviceState;
}

export interface TvEvent {
  id: number;
  device_id: string;
  occurred_at: string;
  received_at: string;
  level: "info" | "warn" | "error";
  kind: string;
  message: string;
  details: {
    reasons?: OutageReason[];
    durationMs?: number;
    from?: string;
    to?: string;
    attempts?: number;
    [key: string]: unknown;
  };
}

export function deviceHealth(device: TvDevice, now: number) {
  const seen = device.last_seen_at ? new Date(device.last_seen_at).getTime() : 0;
  const online = seen > 0 && now - seen < OFFLINE_AFTER_MS;
  return { online, lastSeen: seen ? new Date(seen) : null, silentMs: seen ? now - seen : null };
}

/** The box beats every 5 minutes (tv_box_beat, app 1.53+): two missed and a little, and it is not known to be up. */
export const BOX_ALIVE_MS = 12 * 60_000;

/** How the box stood at its last beat (tv_devices.box_state): the screen on (`inter`), the board in front. */
export interface TvBoxState {
  inter?: boolean;
  front?: boolean;
  [key: string]: unknown;
}

/** The box's marks from its beat: null when the box has never told them (an app before 1.56). */
export function boxIdentity(state: Record<string, unknown> | null): { serial: string; name: string; androidId: string } | null {
  if (!state) return null;
  const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
  const serial = str(state.sn), androidId = str(state.aid);
  const raw = str(state.dn);
  // Every MECOOL box comes named like this: said as "no name of its own".
  const name = raw === "4K Android TV Box" ? "" : raw;
  return serial || androidId ? { serial, name, androidId } : null;
}

/** A box's last beat and how it stood then. */
export interface TvBoxSeen {
  at: string | null;
  state: TvBoxState | null;
}

/**
 * The box itself, beside the page: a board whose page is silent while its box goes on reporting is a
 * different fault (the page stopped, or something covers it) from a box nobody hears from at all.
 * Null when there is nothing to add - the page reports, or the box has never beaten (older app, or a
 * database without the box beat yet).
 *
 * The beat goes on with the screen off (the processor is kept awake), so a beat alone is not "awake":
 * the box's state at the beat says whether its screen was off, or the board not on it.
 */
export function boxStatus(
  device: TvDevice,
  boxSeenAt: string | null | undefined,
  now: number,
  state?: TvBoxState | null,
): string | null {
  if (!boxSeenAt) return null;
  const page = deviceHealth(device, now);
  if (page.online || page.silentMs === null) return null;
  const box = new Date(boxSeenAt).getTime();
  if (!Number.isFinite(box)) return null;
  const silent = formatDuration(page.silentMs);
  if (now - box < BOX_ALIVE_MS) {
    if (state?.inter === false) return `הקופסה מחוברת, אבל המסך שלה כבוי והלוח לא מדווח כבר ${silent}`;
    if (state?.front === false) return `הקופסה ערה ומחוברת, אבל הלוח לא על המסך ולא מדווח כבר ${silent}`;
    return `הקופסה ערה ומחוברת, אבל הלוח עצמו לא מדווח כבר ${silent}`;
  }
  return `גם הקופסה עצמה לא מדווחת כבר ${formatDuration(now - box)}`;
}

/**
 * Long enough that somebody should be told.
 *
 * A screen drops off for a minute or two all the time - a router reboots, the
 * Wi-Fi hiccups, the board reloads itself. Half an hour is past all of that:
 * by then it is off, or on a network that is down, or its app is gone, and
 * none of those fix themselves quietly.
 */
export const SILENT_ALERT_MS = 30 * 60_000;

/**
 * The paired screens nobody has heard from.
 *
 * The device panel has always shown this, in the panel. The trouble is that
 * somebody has to open the panel: a board went dark on shabbat afternoon and
 * was found on Sunday evening, because there was nowhere else the silence
 * showed. This is the list that lets the rest of the admin say so.
 *
 * Only paired screens. One that was never claimed is not a screen that went
 * quiet, it is a box waiting to be set up.
 */
export function silentScreens(devices: TvDevice[], now: number) {
  return devices
    .filter((d) => d.approved)
    .map((d) => ({ device: d, ...deviceHealth(d, now) }))
    .filter((d) => d.silentMs !== null && d.silentMs >= SILENT_ALERT_MS)
    .sort((a, b) => (b.silentMs ?? 0) - (a.silentMs ?? 0));
}

/* -------------------------------------------------------------- devices -- */

export function useTvDevices() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["tv_devices"],
    queryFn: async () => {
      const { data, error } = await tvDb
        .from("tv_devices")
        .select("id,name,approved,approved_at,created_at,last_seen_at,last_boot_at,app_version,info,state")
        .eq("community_id", communityId())
        .order("created_at");
      if (error) throw error;
      return (data ?? []) as TvDevice[];
    },
    // The live feed below brings each report at once; this is the fallback when
    // it drops - before it, a broken feed left the mirror standing until a reload.
    refetchInterval: 8_000,
  });

  // Heartbeats and state reports arrive as UPDATEs; patch the cached row in
  // place so the live mirror follows the TV without refetching the list.
  useEffect(() => {
    const channel = tvDb
      .channel(`tv-admin-devices-${Date.now()}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "tv_devices" }, (p) => {
        if (p.eventType === "UPDATE") {
          queryClient.setQueryData<TvDevice[]>(["tv_devices"], (old) =>
            old?.map((d) => (d.id === (p.new as TvDevice).id ? { ...d, ...(p.new as TvDevice) } : d)),
          );
        } else {
          void queryClient.invalidateQueries({ queryKey: ["tv_devices"] });
        }
      })
      .subscribe();
    return () => {
      void tvDb.removeChannel(channel);
    };
  }, [queryClient]);

  return query;
}

export function useClaimDevice() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ code, name }: { code: string; name: string }) => {
      const { data, error } = await tvDb.rpc("tv_claim", { p_code: code, p_name: name });
      if (error) throw error;
      const claimed = data as { id: string; name: string };
      // The TV still believes it is unpaired until its next report; a command
      // addressed to it makes it report now and show its new name.
      await sendCommand(claimed.id, "identify");
      return claimed;
    },
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: ["tv_devices"] }),
  });
}

export async function renameDevice(id: string, name: string) {
  const { error } = await tvDb.from("tv_devices").update({ name }).eq("community_id", communityId()).eq("id", id);
  if (error) throw error;
}

export async function deleteDevice(id: string) {
  const { error } = await tvDb.from("tv_devices").delete().eq("community_id", communityId()).eq("id", id);
  if (error) throw error;
}

/* ------------------------------------------------------------- commands -- */

export type TvCommandName =
  | "pause"
  | "resume"
  | "next"
  | "prev"
  | "goto"
  | "reload"
  | "theme"
  | "snapshot"
  | "message"
  | "identify"
  | "update";

export async function sendCommand(deviceId: string | null, command: TvCommandName, payload: Record<string, unknown> = {}) {
  const { data: auth } = await tvDb.auth.getUser();
  const { error } = await tvDb
    .from("tv_commands")
    .insert({ device_id: deviceId, command, payload, created_by: auth.user?.id ?? null });
  if (error) throw error;
}

/**
 * Asks a TV for a real screenshot and waits for it. Snapshots are not on the
 * realtime feed (too large for a change event), so the row is polled.
 */
export async function requestSnapshot(deviceId: string, timeoutMs = 25_000): Promise<{ image: string; capturedAt: string }> {
  const askedAt = Date.now();
  await sendCommand(deviceId, "snapshot");
  while (Date.now() - askedAt < timeoutMs) {
    await new Promise((r) => setTimeout(r, 1500));
    const { data } = await tvDb
      .from("tv_snapshots")
      .select("image, captured_at")
      .eq("device_id", deviceId)
      .maybeSingle();
    // Allow for clock skew between this browser and the database.
    if (data && new Date(data.captured_at).getTime() > askedAt - 5000) {
      return { image: data.image as string, capturedAt: data.captured_at as string };
    }
  }
  throw new Error("המסך לא החזיר צילום בזמן. ייתכן שהוא מנותק.");
}

/* --------------------------------------------------------------- config -- */

export function useTvConfig() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ["tv_config_admin"],
    queryFn: async () => {
      const { data, error } = await tvDb.from("tv_config")
        .select("config, updated_at")
        .eq("community_id", communityId())
        .maybeSingle();
      if (error) throw error;
      return { config: normalizeTvConfig(data?.config), updatedAt: (data?.updated_at as string) ?? null };
    },
    // An editor is left open for hours. It follows the stored board (the
    // draft takes each change in under its own edits), so what it shows is
    // what is on the wall plus what was changed here - not a morning copy.
    refetchInterval: 30_000,
  });
  /**
   * Writes a change to the board as it is in the database at that moment.
   *
   * It takes a change, not a finished config, because a finished config was
   * built from a copy read earlier, and writing it puts back everything that
   * changed since - which is how a removed name came back onto a board. The
   * change is applied to a fresh read and written only if nobody wrote in
   * between (compared on updated_at); if somebody did, it is applied again
   * to what they wrote. Resolves to the config actually stored.
   */
  const save = useMutation({
    mutationFn: async (change: (current: TvConfig) => TvConfig): Promise<TvConfig> => {
      const { data: auth } = await tvDb.auth.getUser();
      for (let attempt = 0; attempt < 4; attempt++) {
        const { data: row, error: readError } = await tvDb
          .from("tv_config")
          .select("config, updated_at")
          .eq("community_id", communityId())
          .maybeSingle();
        if (readError) throw readError;
        if (!row) throw new Error("הגדרות הלוח של בית הכנסת הזה לא נמצאו");
        const config = normalizeTvConfig(change(normalizeTvConfig(row.config)));
        let write = tvDb
          .from("tv_config")
          .update({ config, updated_at: new Date().toISOString(), updated_by: auth.user?.id ?? null })
          .eq("community_id", communityId());
        write = row.updated_at === null ? write.is("updated_at", null) : write.eq("updated_at", row.updated_at);
        const { data: written, error } = await write.select("updated_at");
        if (error) throw error;
        if (written && written.length) return config;
        // Somebody saved between the read and the write: go again on theirs.
      }
      throw new Error("הלוח נשמר עכשיו גם ממקום אחר. נסו לשמור שוב.");
    },
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: ["tv_config_admin"] });
      // The save just put the version it replaced on the list (tv_config_versions, by trigger).
      void queryClient.invalidateQueries({ queryKey: ["tv_config_versions"] });
    },
  });
  return { ...query, save };
}

/* ------------------------------------------------------------- versions -- */

interface TvConfigVersion {
  id: string;
  /** When this version was saved (it stood on the screens from then). */
  saved_at: string;
  /** When a newer save replaced it. */
  replaced_at: string;
}

/**
 * The board's earlier versions, newest first: each save keeps the one it
 * replaced (the database does it, tv_config_versions). Listed without their
 * contents - a board can be large - and each is read when it is opened.
 */
export function useTvConfigVersions() {
  return useQuery({
    queryKey: ["tv_config_versions"],
    queryFn: async () => {
      const { data, error } = await tvDb
        .from("tv_config_versions")
        .select("id, saved_at, replaced_at")
        .eq("community_id", communityId())
        .order("replaced_at", { ascending: false })
        .limit(40);
      if (error) throw error;
      return (data ?? []) as TvConfigVersion[];
    },
  });
}

/** One earlier version's board, read as every board is read. */
export async function readTvConfigVersion(id: string): Promise<TvConfig> {
  const { data, error } = await tvDb
    .from("tv_config_versions")
    .select("config")
    .eq("community_id", communityId())
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  if (!data) throw new Error("הגרסה לא נמצאה");
  return normalizeTvConfig(data.config);
}

/* --------------------------------------------------------------- events -- */

/** Newest first, whichever query a line came from. */
const byNewest = (a: TvEvent, b: TvEvent) => new Date(b.occurred_at).getTime() - new Date(a.occurred_at).getTime();

/**
 * The screens' log for the period: the page's and the server's lines, and - from the box's own journal,
 * which is far longer - every line that is a problem and the lines that tell why a board went dark
 * (BOX_LOG_FILTER). Two queries, so that a box's hundreds of ordinary lines never push the page's own log
 * out of the 2000.
 */
export function useTvEvents(days: number) {
  const queryClient = useQueryClient();
  const since = useMemo(() => new Date(Date.now() - days * 86_400_000).toISOString(), [days]);
  const query = useQuery({
    queryKey: ["tv_events", days],
    queryFn: async () => {
      const [main, box] = await Promise.all([
        tvDb
          .from("tv_events")
          .select("*")
          .gte("occurred_at", since)
          .not("kind", "like", "box-%")
          .order("occurred_at", { ascending: false })
          .limit(2000),
        tvDb
          .from("tv_events")
          .select("*")
          .gte("occurred_at", since)
          .like("kind", "box-%")
          .or(BOX_LOG_FILTER)
          .order("occurred_at", { ascending: false })
          .limit(2000),
      ]);
      if (main.error) throw main.error;
      // The box's lines are an addition: their failing never hides the page's log.
      return [...((main.data ?? []) as TvEvent[]), ...((box.error ? [] : box.data ?? []) as TvEvent[])].sort(byNewest);
    },
  });
  useTvEventsLive();
  return query;
}

/**
 * Every new line refreshes the log - once per 3 seconds at most: a box back from a night offline sends
 * its journal 100 lines at a time, and each line is its own insert.
 */
function useTvEventsLive() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const channel = tvDb
      .channel(`tv-admin-events-${Date.now()}-${Math.random().toString(36).slice(2)}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "tv_events" }, () => {
        if (timer) return;
        timer = setTimeout(() => {
          timer = undefined;
          void queryClient.invalidateQueries({ queryKey: ["tv_events"] });
        }, 3_000);
      })
      .subscribe();
    return () => {
      if (timer) clearTimeout(timer);
      void tvDb.removeChannel(channel);
    };
  }, [queryClient]);
}

/** One screen's whole box journal for the period, read when it is asked for (the source filter "יומן הקופסה" with one screen chosen). */
export function useBoxJournal(deviceId: string | null, days: number) {
  const since = useMemo(() => new Date(Date.now() - days * 86_400_000).toISOString(), [days]);
  return useQuery({
    queryKey: ["tv_events", "box", deviceId, days],
    enabled: !!deviceId,
    queryFn: async () => {
      const { data, error } = await tvDb
        .from("tv_events")
        .select("*")
        .eq("device_id", deviceId)
        .like("kind", "box-%")
        .gte("occurred_at", since)
        .order("occurred_at", { ascending: false })
        .limit(2000);
      if (error) throw error;
      return (data ?? []) as TvEvent[];
    },
  });
}

/**
 * When each screen's box last beat, and how it stood then (tv_devices.box_seen_at, box_state), by screen.
 * Its own small query: a database without the columns yet (the black box migration not applied) answers
 * with an error, and then nothing is known - the device list itself must never fail over it.
 */
export function useTvBoxSeen() {
  return useQuery({
    queryKey: ["tv_box_seen"],
    queryFn: async (): Promise<Record<string, TvBoxSeen>> => {
      const { data, error } = await tvDb.from("tv_devices").select("id,box_seen_at,box_state").eq("community_id", communityId());
      if (error) return {};
      return Object.fromEntries(
        ((data ?? []) as { id: string; box_seen_at: string | null; box_state: TvBoxState | null }[]).map((d) => [
          d.id,
          { at: d.box_seen_at, state: d.box_state && typeof d.box_state === "object" ? d.box_state : null },
        ]),
      );
    },
    refetchInterval: 60_000,
  });
}

interface UploadedTvImage {
  url: string;
  /** Set when the picture is too small to be sharp on the TV. */
  lowRes: { width: number; height: number } | null;
}

/**
 * Uploads an image for the board (slideshow / background) to the public media
 * bucket, first resampled for the TV (see tvImage.ts).
 */
/** A short film for an occasion's frame of pictures (media.ts): as it is, into its own storage. */
export async function uploadTvVideo(file: File): Promise<string> {
  const type = (VIDEO_TYPES as readonly string[]).includes(file.type) ? file.type : /\.webm$/i.test(file.name) ? "video/webm" : /\.(mp4|m4v)$/i.test(file.name) ? "video/mp4" : "";
  if (!type) throw new Error(`"${file.name}": אפשר להעלות סרטון מסוג mp4 או webm (הסרטונים הרגילים של הטלפון).`);
  if (file.size > MAX_VIDEO_BYTES)
    throw new Error(`"${file.name}" גדול מדי (${Math.round(file.size / 1024 / 1024)} מגה). אפשר עד ${MAX_VIDEO_BYTES / 1024 / 1024} מגה - סרטון קצר, של חצי דקה עד דקה.`);
  const path = `tv/${crypto.randomUUID()}.${type === "video/webm" ? "webm" : "mp4"}`;
  const { error } = await tvDb.storage.from("community-video").upload(path, file, { cacheControl: "31536000", upsert: false, contentType: type });
  if (error) throw new Error(error.message || "העלאת הסרטון נכשלה");
  return tvDb.storage.from("community-video").getPublicUrl(path).data.publicUrl;
}

export async function uploadTvImage(file: File): Promise<UploadedTvImage> {
  const image = await prepareTvImage(file);
  const path = `tv/${crypto.randomUUID()}.${image.extension}`;
  const { error } = await tvDb.storage
    .from("community-media")
    .upload(path, image.blob, { cacheControl: "31536000", upsert: false, contentType: image.blob.type || file.type });
  if (error) throw new Error(error.message || "העלאת התמונה נכשלה");
  return {
    url: tvDb.storage.from("community-media").getPublicUrl(path).data.publicUrl,
    lowRes: image.lowRes ? { width: image.sourceWidth, height: image.sourceHeight } : null,
  };
}
