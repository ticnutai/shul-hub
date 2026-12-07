/**
 * The pictures tab (the gabbai of אפי קפיטל, 7.12.2026): every screen of
 * pictures on the board in one place - a new screen, or one that is there
 * already (a screen of pictures, an occasion's pictures, the old slideshow) -
 * and in it pictures added, replaced, moved, chosen several at a time and
 * deleted, or all of them at once. A screen of pictures has its own look
 * too: one picture or a collage, the frame, how a picture fits it.
 *
 * Everything here is the board's own, whatever page or occasion the editor
 * is on (`editBoard`): a screen of pictures takes its turn on every page alike.
 */
import { useRef, useState, type DragEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { ArrowLeft, ArrowRight, Eye, ImagePlus, Images, Pencil, Plus, RefreshCw, Trash2 } from "lucide-react";
import { confirmAction } from "@/components/ConfirmDialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import type { TvConfig } from "@/tv/config";
import { readOccasions, MAX_OCCASION_PICTURES } from "@/tv/occasions";
import {
  FIT_NAMES, FOCUS_NAMES, FRAME_NAMES, GALLERY_GROUNDS, GALLERY_LAYOUTS, GROUND_NAMES, LAYOUT_COUNT, LAYOUT_NAMES,
  MAX_GALLERIES, MAX_GALLERY_PICTURES, PICTURE_FITS, PICTURE_FOCI, PICTURE_FRAMES, newGallery,
  type Gallery, type GalleryPicture, type PictureFit, type PictureFocus,
} from "@/tv/galleries";
import { Section, Segments, Stepper, SwitchRow, SELECT_CLASS } from "./editorParts";
import { FileButton, useUpload } from "./Upload";

type Edit = (key: string, update: (c: TvConfig) => TvConfig) => void;
/** The screen open: a screen of pictures, an occasion's pictures, or the old slideshow. */
type Open = { kind: "gallery"; id: string } | { kind: "occasion"; id: string } | { kind: "slideshow" } | null;

const isUploaded = (u: string) => u.startsWith("https://");

export function PicturesTab({ board, editBoard, onPreview }: { board: TvConfig; editBoard: Edit; onPreview: (screen: string) => void }) {
  const [open, setOpen] = useState<Open>(board.galleries[0] ? { kind: "gallery", id: board.galleries[0].id } : null);
  const occasions = readOccasions(board).filter((o) => o.pictures.some(isUploaded) || (o.uploads ?? []).length > 0);
  const editGallery = (id: string, key: string, change: (g: Gallery) => Gallery) =>
    editBoard(`gallery:${id}:${key}`, (c) => ({ ...c, galleries: c.galleries.map((g) => (g.id === id ? change(g) : g)) }));

  const addGallery = () => {
    if (board.galleries.length >= MAX_GALLERIES) return toast.error(`אפשר עד ${MAX_GALLERIES} מסכי תמונות`);
    const g = newGallery(`מסך תמונות ${board.galleries.length + 1}`);
    editBoard(`gallery-new:${g.id}`, (c) => ({ ...c, galleries: [...c.galleries, g] }));
    setOpen({ kind: "gallery", id: g.id });
  };
  const removeGallery = async (g: Gallery) => {
    const ok = await confirmAction({ title: `למחוק את "${g.name}"?`, description: `המסך וכל ${g.pictures.length} התמונות שבו יימחקו מהלוח. אפשר להחזיר עם "צעד אחורה" (Ctrl+Z) עד השמירה.`, confirmLabel: "מחיקת המסך" });
    if (!ok) return;
    editBoard(`gallery-del:${g.id}`, (c) => ({ ...c, galleries: c.galleries.filter((x) => x.id !== g.id) }));
    setOpen(null);
  };

  const gallery = open?.kind === "gallery" ? board.galleries.find((g) => g.id === open.id) : undefined;
  const occasion = open?.kind === "occasion" ? readOccasions(board).find((o) => o.id === open.id) : undefined;

  return (
    <>
      <Section
        id="pictures-screens"
        title="מסכי תמונות"
        hint="כל מסך תמונות מקבל תור משלו בסבב של הלוח, בכל העמודים. פותחים מסך חדש, או בוחרים מסך שכבר קיים כדי להוסיף בו תמונות, להחליף או למחוק."
        aside={
          <Button type="button" size="sm" className="ms-auto" onClick={addGallery} data-testid="pictures-new-screen">
            <Plus className="size-4" aria-hidden />
            מסך תמונות חדש
          </Button>
        }
      >
        <div className="grid gap-2 sm:grid-cols-2" data-testid="pictures-screens">
          {board.galleries.map((g) => (
            <ScreenCard
              key={g.id}
              name={g.name}
              note={`${g.pictures.length} תמונות · ${LAYOUT_NAMES[g.layout]}${g.enabled ? "" : " · כבוי"}`}
              cover={g.pictures[0]?.url}
              active={open?.kind === "gallery" && open.id === g.id}
              onOpen={() => setOpen({ kind: "gallery", id: g.id })}
            />
          ))}
          {occasions.map((o) => (
            <ScreenCard
              key={o.id}
              name={o.name}
              note={`תמונות של מועד · ${o.pictures.filter(isUploaded).length} תמונות`}
              cover={o.pictures.find(isUploaded)}
              active={open?.kind === "occasion" && open.id === o.id}
              onOpen={() => setOpen({ kind: "occasion", id: o.id })}
            />
          ))}
          {board.slideshow.images.length > 0 && (
            <ScreenCard
              name="מצגת התמונות"
              note={`${board.slideshow.images.length} תמונות`}
              cover={board.slideshow.images[0]?.url}
              active={open?.kind === "slideshow"}
              onOpen={() => setOpen({ kind: "slideshow" })}
            />
          )}
          {!board.galleries.length && !occasions.length && !board.slideshow.images.length && (
            <p className="text-sm text-muted-foreground sm:col-span-2">עוד אין מסכי תמונות. "מסך תמונות חדש" פותח את הראשון.</p>
          )}
        </div>
      </Section>

      {gallery && (
        <Section
          id="pictures-editor"
          title={`עריכה: ${gallery.name}`}
          hint="מוסיפים תמונות (כמה יחד, או גוררים אותן לכאן), מסמנים כמה ומוחקים, מחליפים תמונה, ומזיזים ימינה ושמאלה כדי לשנות את הסדר."
          aside={
            <span className="ms-auto flex gap-1">
              <Button type="button" size="sm" variant="outline" onClick={() => onPreview(`gallery:${gallery.id}`)} disabled={!gallery.pictures.length}>
                <Eye className="size-4" aria-hidden />
                הצגה בתצוגה המקדימה
              </Button>
              <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => void removeGallery(gallery)}>
                <Trash2 className="size-4" aria-hidden />
                מחיקת המסך
              </Button>
            </span>
          }
        >
          <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-end">
            <label className="text-xs">
              שם המסך (רק בעורך)
              <Input className="mt-1 h-9" value={gallery.name} maxLength={60} aria-label="שם מסך התמונות" onChange={(e) => editGallery(gallery.id, "name", (g) => ({ ...g, name: e.target.value }))} />
            </label>
            <SwitchRow label="המסך מוצג בלוח" ariaLabel="מסך התמונות מוצג בלוח" checked={gallery.enabled} onChange={(on) => editGallery(gallery.id, "on", (g) => ({ ...g, enabled: on }))} />
          </div>
          <PictureGrid
            pictures={gallery.pictures}
            max={MAX_GALLERY_PICTURES}
            details
            onChange={(key, pictures) => editGallery(gallery.id, key, (g) => ({ ...g, pictures }))}
          />
        </Section>
      )}

      {gallery && (
        <Section id="pictures-look" title="סידור, מסגרות והתאמה" hint="איך התמונות עומדות על המסך: אחת או קולאז' של כמה, באיזו מסגרת, ואם התמונה ממלאת את המסגרת או נראית כולה.">
          <GalleryLook gallery={gallery} edit={(key, change) => editGallery(gallery.id, key, change)} />
        </Section>
      )}

      {occasion && (
        <Section id="pictures-editor" title={`עריכה: ${occasion.name}`} hint={`התמונות שמוצגות במסך של המועד. עד ${MAX_OCCASION_PICTURES} תמונות.`}>
          <PictureGrid
            pictures={occasion.pictures.filter(isUploaded).map((url) => ({ url }))}
            max={MAX_OCCASION_PICTURES}
            onChange={(key, pictures) =>
              editBoard(`occasion-pictures:${occasion.id}:${key}`, (c) => ({
                ...c,
                occasions: readOccasions(c).map((o) => {
                  if (o.id !== occasion.id) return o;
                  const urls = pictures.map((p) => p.url);
                  const removed = new Set(o.pictures.filter((u) => isUploaded(u) && !urls.includes(u)));
                  return {
                    ...o,
                    pictures: [...o.pictures.filter((u) => !isUploaded(u)), ...urls].slice(0, MAX_OCCASION_PICTURES),
                    uploads: [...new Set([...urls, ...(o.uploads ?? []).filter((u) => !removed.has(u))])],
                  };
                }),
              }))
            }
          />
        </Section>
      )}

      {open?.kind === "slideshow" && (
        <Section id="pictures-editor" title="עריכה: מצגת התמונות" hint="המצגת הישנה של הלוח. עד 40 תמונות.">
          <PictureGrid
            pictures={board.slideshow.images}
            max={40}
            onChange={(key, pictures) =>
              editBoard(`slideshow-pictures:${key}`, (c) => ({ ...c, slideshow: { ...c.slideshow, images: pictures.map((p) => ({ url: p.url, caption: p.caption })) } }))
            }
          />
        </Section>
      )}
    </>
  );
}

function ScreenCard({ name, note, cover, active, onOpen }: { name: string; note: string; cover?: string; active: boolean; onOpen: () => void }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-pressed={active}
      className={`flex items-center gap-3 rounded-lg border p-2 text-start transition-colors hover:bg-muted ${active ? "border-primary bg-primary/5 ring-1 ring-primary" : ""}`}
    >
      {cover ? (
        <img src={cover} alt="" className="h-12 w-20 shrink-0 rounded object-cover" />
      ) : (
        <span className="flex h-12 w-20 shrink-0 items-center justify-center rounded bg-muted text-muted-foreground">
          <Images className="size-5" aria-hidden />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate font-semibold">{name}</span>
        <span className="block truncate text-xs text-muted-foreground">{note}</span>
      </span>
      <Pencil className="size-4 shrink-0 text-muted-foreground" aria-hidden />
    </button>
  );
}

/**
 * The pictures of one screen: added (several at once, or dropped here),
 * replaced, moved, chosen and deleted - those chosen, or all of them.
 * `details`: each picture's caption, fit and what stays in sight.
 */
export function PictureGrid({ pictures, max, details = false, onChange }: { pictures: GalleryPicture[]; max: number; details?: boolean; onChange: (key: string, pictures: GalleryPicture[]) => void }) {
  const { uploading, upload } = useUpload();
  const [chosen, setChosen] = useState<Set<number>>(new Set());
  const [over, setOver] = useState(false);
  const replaceInput = useRef<HTMLInputElement>(null);
  const replacing = useRef<number | null>(null);
  const room = max - pictures.length;

  const add = (files: File[]) => {
    const images = files.filter((f) => f.type.startsWith("image/"));
    if (!images.length) return;
    if (room <= 0) return toast.error(`במסך הזה אפשר עד ${max} תמונות`);
    const take = images.slice(0, room);
    if (take.length < images.length) toast.warning(`נוספו ${take.length} בלבד - במסך הזה אפשר עד ${max} תמונות`);
    void upload(take, (urls) => {
      onChange("add", [...pictures, ...urls.map((url) => ({ url }))]);
      toast.success(urls.length > 1 ? `${urls.length} תמונות נוספו` : "התמונה נוספה");
    });
  };
  const replace = (files: FileList | null) => {
    const i = replacing.current;
    replacing.current = null;
    if (i === null || !files?.length) return;
    void upload([files[0]], ([url]) => {
      onChange(`replace:${i}`, pictures.map((p, j) => (j === i ? { ...p, url } : p)));
      toast.success("התמונה הוחלפה");
    });
  };
  const removeAt = (indexes: Set<number>) => {
    onChange(`remove:${[...indexes].join(",")}`, pictures.filter((_, i) => !indexes.has(i)));
    setChosen(new Set());
  };
  const removeChosen = async () => {
    const ok = await confirmAction({ title: `למחוק ${chosen.size} תמונות?`, description: 'אפשר להחזיר עם "צעד אחורה" (Ctrl+Z) עד השמירה.', confirmLabel: "מחיקה" });
    if (ok) removeAt(chosen);
  };
  const clearAll = async () => {
    const ok = await confirmAction({ title: `למחוק את כל ${pictures.length} התמונות במסך?`, description: 'המסך נשאר, ריק. אפשר להחזיר עם "צעד אחורה" (Ctrl+Z) עד השמירה.', confirmLabel: "מחק הכל" });
    if (ok) removeAt(new Set(pictures.map((_, i) => i)));
  };
  const move = (i: number, by: number) => {
    const j = i + by;
    if (j < 0 || j >= pictures.length) return;
    const next = [...pictures];
    [next[i], next[j]] = [next[j], next[i]];
    onChange(`move:${i}:${j}`, next);
    setChosen(new Set());
  };
  const setOne = (i: number, key: string, patch: Partial<GalleryPicture>) =>
    onChange(`${key}:${i}`, pictures.map((p, j) => {
      if (j !== i) return p;
      const n: GalleryPicture = { ...p, ...patch };
      if (!n.caption) delete n.caption;
      if (!n.fit) delete n.fit;
      if (!n.focus || n.focus === "center") delete n.focus;
      return n;
    }));
  const toggle = (i: number) => setChosen((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setOver(false);
    add(Array.from(e.dataTransfer.files));
  };

  return (
    <div
      className={`space-y-3 rounded-lg ${over ? "outline-dashed outline-2 outline-primary" : ""}`}
      onDragOver={(e) => { if (e.dataTransfer.types.includes("Files")) { e.preventDefault(); setOver(true); } }}
      onDragLeave={() => setOver(false)}
      onDrop={onDrop}
      data-testid="picture-grid"
    >
      <div className="flex flex-wrap items-center gap-2">
        <FileButton label="הוספת תמונות" multiple busy={uploading} onFiles={add} ariaLabel="הוספת תמונות למסך" variant="default" />
        {pictures.length > 0 && (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => setChosen(chosen.size === pictures.length ? new Set() : new Set(pictures.map((_, i) => i)))}>
              {chosen.size === pictures.length ? "ביטול הבחירה" : "בחירת הכל"}
            </Button>
            <Button type="button" size="sm" variant="outline" className="text-destructive" disabled={!chosen.size} onClick={() => void removeChosen()}>
              <Trash2 className="size-4" aria-hidden />
              מחיקת הנבחרות{chosen.size ? ` (${chosen.size})` : ""}
            </Button>
            <Button type="button" size="sm" variant="ghost" className="text-destructive" onClick={() => void clearAll()}>
              מחק הכל
            </Button>
          </>
        )}
        <span className="ms-auto text-xs text-muted-foreground">{pictures.length} מתוך {max}</span>
      </div>
      <input ref={replaceInput} type="file" accept="image/*" hidden aria-label="תמונה במקום" onChange={(e) => { replace(e.target.files); e.target.value = ""; }} />
      {pictures.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border-2 border-dashed p-8 text-center text-sm text-muted-foreground">
          <ImagePlus className="size-8" aria-hidden />
          אין עדיין תמונות במסך. "הוספת תמונות" - או גוררים תמונות מהמחשב לכאן.
        </div>
      ) : (
        <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-4" data-testid="picture-tiles">
          {pictures.map((p, i) => (
            <li key={`${p.url}#${i}`} className={`overflow-hidden rounded-lg border bg-card ${chosen.has(i) ? "border-primary ring-2 ring-primary" : ""}`} data-testid="picture-tile">
              <div className="relative">
                <button type="button" className="block w-full" onClick={() => toggle(i)} aria-label={`בחירת תמונה ${i + 1}`} aria-pressed={chosen.has(i)}>
                  <img src={p.url} alt="" className="aspect-video w-full object-cover" loading="lazy" />
                </button>
                <span className="pointer-events-none absolute right-1.5 top-1.5 flex size-6 items-center justify-center rounded-md border-2 border-white bg-black/40 text-xs font-bold text-white">
                  {chosen.has(i) ? "✓" : i + 1}
                </span>
              </div>
              <div className="flex items-center gap-0.5 p-1">
                <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="הזזה ימינה" title="הזזה ימינה (קודם)" disabled={i === 0} onClick={() => move(i, -1)}>
                  <ArrowRight className="size-4" />
                </Button>
                <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="הזזה שמאלה" title="הזזה שמאלה (אחר כך)" disabled={i === pictures.length - 1} onClick={() => move(i, 1)}>
                  <ArrowLeft className="size-4" />
                </Button>
                <Button type="button" size="icon" variant="ghost" className="size-8" aria-label="החלפת התמונה" title="החלפת התמונה" disabled={uploading} onClick={() => { replacing.current = i; replaceInput.current?.click(); }}>
                  <RefreshCw className="size-4" />
                </Button>
                <Button type="button" size="icon" variant="ghost" className="ms-auto size-8 text-destructive" aria-label="מחיקת התמונה" title="מחיקת התמונה" onClick={() => removeAt(new Set([i]))}>
                  <Trash2 className="size-4" />
                </Button>
              </div>
              {details && (
                <div className="space-y-1 border-t p-1.5">
                  <Input className="h-8 text-xs" placeholder="כיתוב (לא חובה)" maxLength={120} value={p.caption ?? ""} aria-label={`כיתוב לתמונה ${i + 1}`} onChange={(e) => setOne(i, "caption", { caption: e.target.value })} />
                  <div className="grid gap-1">
                    <select className={`${SELECT_CLASS} h-8 w-full text-xs`} aria-label={`התאמה למסגרת, תמונה ${i + 1}`} value={p.fit ?? ""} onChange={(e) => setOne(i, "fit", { fit: (e.target.value || undefined) as PictureFit | undefined })}>
                      <option value="">התאמה: כמו בכל המסך</option>
                      {PICTURE_FITS.map((f) => <option key={f} value={f}>התאמה: {f === "cover" ? "ממלאת את המסגרת" : "רואים את כולה"}</option>)}
                    </select>
                    <select className={`${SELECT_CLASS} h-8 w-full text-xs`} aria-label={`מה נשאר בתמונה, תמונה ${i + 1}`} value={p.focus ?? "center"} onChange={(e) => setOne(i, "focus", { focus: e.target.value as PictureFocus })}>
                      {PICTURE_FOCI.map((f) => <option key={f} value={f}>החלק שנשאר: {FOCUS_NAMES[f]}</option>)}
                    </select>
                  </div>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** A screen of pictures' look: the collage, the frame, the fit, the ground, how long, when. */
function GalleryLook({ gallery: g, edit }: { gallery: Gallery; edit: (key: string, change: (g: Gallery) => Gallery) => void }) {
  return (
    <div className="space-y-4" data-testid="gallery-look">
      <Row label="סידור (קולאז')">
        <Segments label="סידור התמונות" value={g.layout} onChange={(layout) => edit("layout", (x) => ({ ...x, layout }))}
          options={GALLERY_LAYOUTS.map((id) => ({ id, name: LAYOUT_NAMES[id], hint: `${LAYOUT_COUNT[id]} בכל פעם` }))} />
      </Row>
      <Row label="מסגרת לכל תמונה">
        <Segments label="מסגרת לתמונות" value={g.frame} onChange={(frame) => edit("frame", (x) => ({ ...x, frame }))}
          options={PICTURE_FRAMES.map((id) => ({ id, name: FRAME_NAMES[id] }))} />
      </Row>
      <Row label="התאמת התמונה למסגרת">
        <Segments label="התאמת התמונה למסגרת" value={g.fit} onChange={(fit) => edit("fit", (x) => ({ ...x, fit }))}
          options={PICTURE_FITS.map((id) => ({ id, name: FIT_NAMES[id] }))} />
      </Row>
      <Row label="רקע המסך">
        <Segments label="רקע מסך התמונות" value={g.ground} onChange={(ground) => edit("ground", (x) => ({ ...x, ground }))}
          options={GALLERY_GROUNDS.map((id) => ({ id, name: GROUND_NAMES[id] }))} />
      </Row>
      <div className="grid gap-3 sm:grid-cols-2">
        <label className="text-xs">
          כותרת מעל התמונות (לא חובה)
          <Input className="mt-1 h-9" value={g.title} maxLength={80} placeholder="למשל: תמונות מהחנוכה" aria-label="כותרת מסך התמונות" onChange={(e) => edit("title", (x) => ({ ...x, title: e.target.value }))} />
        </label>
        <div className="flex items-center gap-2 text-sm">
          זמן לכל {g.layout === "one" ? "תמונה" : "קולאז'"}:
          <Stepper label="זמן לכל תמונה" value={g.seconds} min={3} max={60} step={1} format={(v) => `${v} שניות`} onChange={(seconds) => edit("seconds", (x) => ({ ...x, seconds }))} />
        </div>
      </div>
      <div className="flex flex-wrap gap-x-5 gap-y-2">
        <SwitchRow label="כיתוב מתחת לתמונות" checked={g.captions} onChange={(captions) => edit("captions", (x) => ({ ...x, captions }))} />
        <SwitchRow label="תנועה איטית (התקרבות)" checked={g.motion} onChange={(motion) => edit("motion", (x) => ({ ...x, motion }))} />
        <SwitchRow label="גם בשבת ובחג" checked={g.days === "all"} onChange={(on) => edit("days", (x) => ({ ...x, days: on ? "all" : "weekdays" }))} />
      </div>
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="space-y-1.5">
      <div className="text-sm font-semibold">{label}</div>
      {children}
    </div>
  );
}
