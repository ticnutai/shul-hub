import { createContext, useContext, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { AutoScroll } from './AutoScroll';
import { OverflowContext } from './overflowContext';
import { textLook, turnOf, wraps, type BoardElement, type ElementBinding, type ElementScroll } from './elements';
import {useDeadlines, DeadlineCard} from './DeadlineContext';
import { lineFloor, useFitLine } from './useFitLine';
import { useFitText } from './useFitText';
import { useFitList } from './useFitList';
import { DEFAULT_NEXT_MARK, fadesPast, pastOpacity, inkOn, markAlpha, markColour, nextRow, tint, nextRowStyle, rowPast, rowMinutes } from './nextMark';
import { jerusalemMinutes } from './useBoardData';
import { listPage, useListPaging } from './listPaging';
import { pictureGroups, type PictureSize } from './pictureGroups';
import { isVideo } from './media';
import { useHebrewDay } from './hebrewDay';
import { chanukahCandles, chanukahNightName, litCandles } from './chanukiah';
import { RabbiCard } from './TvSignature';

import type { ElementData, PrayerGroup } from './elementContent';
export type { ElementData } from './elementContent';
const Context = createContext<ElementData | undefined>(undefined);
export const ElementDataProvider = Context.Provider;
export function BoundElement({ element }: { element: BoardElement }) {
  const data = useContext(Context);
  // A frame that takes turns shows the content whose turn it is.
  const turns = element.binding && element.alternates?.length ? turnsNow([element.binding, ...element.alternates], data, element.empties).map((t) => t.binding) : null;
  const shown = turns && data ? turns[turnOf(turns.length, data.turnSeconds ?? element.alternateSeconds, data.now)] : element.binding;
  // One line standing in for a list is centred: the list's own side is its rows'.
  const e = shown === element.binding ? element : { ...element, binding: shown, ...(element.empties && shown === 'dafYomi' ? { align: undefined } : {}) };
  // The board's one beat, for what turns inside this content (its list's pages, its notices): once for each
  // round of the frame's turns. On the same beat as the turns, the prayers came back always on their first
  // page and the notices always on the same one - the rest never reached the wall.
  const pace = data?.turnSeconds ? data.turnSeconds * (turns?.length ?? 1) : undefined;
  const deadlines=useDeadlines();
  const paging = useListPaging();
  // Rows taken off each page of a list that does not fit even at its smallest (useFitList): the rest go to the next page.
  const [fewer, setFewer] = useState(0);
  const day = data?.now.toDateString();
  useEffect(() => setFewer(0), [e.id, e.fontSize, e.width, e.height, e.rowsPerPage, e.binding, day]);
  const countdown=deadlines[0];
  const look = textLook(e);
  const style: CSSProperties = { width: '100%', height: '100%', fontSize: `${e.fontSize}cqh`, ...look };
  if (!data) {
    const labels = {clock:'12:00',analog:'◷',prayers:'זמני תפילות',lessons:'שיעורי תורה',title:'שם בית הכנסת',date:'תאריך עברי',occasion:'המועד היום',zmanim:'זמני היום',footer:'פרשה ולימוד יומי',logos:'לוגואים',announcements:'הודעות',parasha:'פרשת השבוע',dafYomi:'דף יומי',amudYomi:'עמוד יומי',seasonal:'תוספות לתפילה',occasionPictures:'תמונות המועד',chanukiah:'נרות החנוכייה',rabbiCard:'כרטיס הרב',shabbatIn:'כניסת השבת',shabbatOut:'צאת השבת',chanukahNight:'נר רביעי',fast:'זמני הצום',shabbatTimes:'זמני השבת',shabbatDay:'שבת קודש',occasionText:'מילות המועד'};
    return <div style={{ ...style, display: 'grid', placeItems: 'center' }}>{e.binding ? labels[e.binding] : e.text}</div>;
  }
  if(e.binding==='prayers' && countdown?.stage==='panel') return <DeadlineCard alert={countdown}/>;
  // This Shabbat's start and end, and the rest of its table, as lines (the Shabbat rooms); the long ones break.
  if (e.binding === 'shabbatTimes' || e.binding === 'shabbatDay') {
    const row = (re: RegExp) => data.shabbat?.find(([l]) => re.test(l))?.[1];
    const lines = e.binding === 'shabbatTimes'
      ? [['כניסת שבת', row(/כניסת/)], ['צאת השבת', row(/יציאת/)]]
      : (data.shabbat ?? []).filter(([l]) => !/כניסת|יציאת/.test(l));
    return <TimeLines lines={lines.flatMap(([label, time]) => (label && time ? [{ label, times: [{ time }] }] : []))} e={e} empty="זמני השבת" />;
  }
  if (e.binding === 'occasionText') return <FitWrap binding={e.binding} text={data.occasionText ?? ''} e={e} lineHeight={1.35} />;
  if (e.binding === 'fast') return <TimeLines lines={data.fast ?? []} e={e} empty="אין צום היום" />;
  if (e.binding === 'prayers' && e.byPrayer) return <TimeLines lines={data.prayerGroups ?? []} e={e} empty="לא הוגדרו תפילות להיום" />;
  if(e.binding==='logos') return <div data-content-binding="logos" style={{...style,display:'flex',justifyContent:'center',gap:'1cqw'}}>{data.logos?.map(l=><img key={l.url} src={l.url} alt={l.name} style={{maxWidth:'100%',height:'100%',objectFit:'contain'}} />)}</div>;
  // One line that shrinks to fit (a name, a date, the parasha); paragraphs wrap.
  // Made smaller to fit, or broken into lines at its own size: the part's "גלישת שורות" (wraps()).
  // This Shabbat, as a table: every row in full light - nothing over, nothing faded - and always inside its frame:
  // the letters no larger than its height leaves each row, a long haftarah on a second line rather than out of the side.
  if (e.binding === 'shabbat') {
    const rows = data.shabbat ?? [];
    // Across too: the widest row whose value is a time (a long haftarah may wrap) - a letter about half its height, the board 16:9.
    const widest = Math.max(8, ...rows.filter(([, v]) => /^[\d:—]+$/.test(v)).map(([l, v]) => l.length + v.length + 2));
    const fit = Math.min(e.fontSize, (e.height / Math.max(1, rows.length + 0.6)) * 0.6, (e.width * 16 / 9) / (widest * 0.55));
    return <div data-content-binding="shabbat" dir="rtl" style={{ ...style, fontSize: `${fit}cqh`, display: 'flex', flexDirection: 'column', justifyContent: 'space-evenly', overflow: 'hidden' }}>
      {rows.map(([label, value]) => <div key={label} style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: '1.5cqw', lineHeight: 1.15, minWidth: 0 }}>
        <span style={{ flexShrink: 0 }}>{label}</span><b dir={/^[\d:—]+$/.test(value) ? 'ltr' : undefined} style={{ textAlign: 'left', minWidth: 0, overflowWrap: 'anywhere' }}>{value}</b>
      </div>)}
      {!rows.length && <span style={{ margin: 'auto', fontSize: '.65em' }}>זמני השבת</span>}
    </div>;
  }
  if (e.binding === 'shabbatTitle') return wraps(e) ? <FitWrap binding={e.binding} text={data.shabbatTitle ?? 'שבת קודש'} e={e} lineHeight={1.2} /> : <FitLine binding={e.binding} text={data.shabbatTitle ?? 'שבת קודש'} e={e} />;
  // The date is one line, always whole: broken, its second half fell below the frame and was not seen.
  // It may go a little smaller than other lines, for a long date in a kit's narrow plate.
  if (e.binding === 'shabbatIn' || e.binding === 'shabbatOut') return <FitLine binding={e.binding} text={data[e.binding] ?? ''} e={e} />;
  if(e.binding==='date') return <FitLine binding={e.binding} text={data.date ?? ''} e={e} floor={0.35} />;
  if(e.binding==='title'||e.binding==='occasion'||e.binding==='parasha'||e.binding==='dafYomi'||e.binding==='amudYomi'||e.binding==='seasonal') return wraps(e) ? <FitWrap binding={e.binding} text={data[e.binding] ?? ''} e={e} lineHeight={1.2} /> : <FitLine binding={e.binding} text={data[e.binding] ?? ''} e={e} />;
  if((e.binding==='footer'||e.binding==='announcements') && e.scroll) return <Scrolling mode={e.scroll}><div data-content-binding={e.binding} dir="rtl" style={{ display: 'grid', alignItems: 'center', justifyItems: justify(e), whiteSpace: 'pre-wrap', lineHeight: 1.4, fontSize: `${e.fontSize}cqh`, ...look }}>{data[e.binding]}</div></Scrolling>;
  if (e.binding === 'occasionPictures') {
    const pics = data.occasionPictures ?? [];
    if (!pics.length) return <div data-content-binding="occasionPictures" style={{ ...style, display: 'grid', placeItems: 'center', fontSize: '2.2cqh' }}>מעלים תמונות למועד בעורך, בלשונית "מועדים"</div>;
    return <PictureTurns pics={pics} frame={(e.width * 16) / (e.height * 9)} seconds={e.alternateSeconds ?? 20} />;
  }
  if (e.binding === 'chanukiah') return <Chanukiah now={data.now} menorah={e.text} />;
  if (e.binding === 'chanukahNight') return <ChanukahNight e={e} now={data.now} />;
  if (e.binding === 'rabbiCard') return <RabbiCard signature={data.signature} height={e.height} width={e.width} />;
  if(e.binding==='announcements' && !wraps(e)) return <Notices text={data.announcements ?? ''} e={e} pace={pace} />;
  // The day's line, too long on a day with much to say (Rosh Chodesh in Chanukah): its parts in turns.
  if(e.binding==='footer' && !wraps(e) && !e.scroll) return <Notices binding="footer" split={/ {3}· {3}/} text={data.footer ?? ''} e={e} pace={pace} />;
  if(e.binding==='footer'||e.binding==='announcements') return wraps(e) ? <FitWrap binding={e.binding} text={data[e.binding] ?? ''} e={e} lineHeight={1.4} /> : <FitBlock binding={e.binding} text={data[e.binding] ?? ''} e={e} />;
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Jerusalem', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(data.now);
  if (e.binding === 'clock') return <div data-content-binding="clock" dir="ltr" style={{ ...style, display: 'grid', placeItems: 'center' }}>{parts}</div>;
  if (e.binding === 'analog') {
    const [h, m] = parts.split(':').map(Number);
    return <svg data-content-binding="analog" viewBox="0 0 100 100" width="100%" height="100%" style={{ color: e.color }} aria-label={`שעון ${parts}`}>
      {Array.from({ length: 12 }, (_, i) => <text key={i} x={50 + 38 * Math.sin((i + 1) * Math.PI / 6)} y={53 + 38 * -Math.cos((i + 1) * Math.PI / 6)} fill="currentColor" textAnchor="middle" fontSize="8">{i + 1}</text>)}
      <path d="M50 52V25" stroke="currentColor" strokeWidth="2.4" transform={`rotate(${h * 30 + m / 2} 50 50)`} />
      <path d="M50 53V15" stroke="currentColor" strokeWidth="1.3" transform={`rotate(${m * 6} 50 50)`} /><circle cx="50" cy="50" r="2" fill="currentColor" />
    </svg>;
  }
  const rows = e.binding === 'prayers' ? data.prayers : e.binding==='zmanim' ? (data.zmanim??[]).filter((_,i)=>e.zmanKeys?e.zmanKeys.includes(data.zmanKeys?.[i] as NonNullable<BoardElement['zmanKeys']>[number]):!data.hiddenZmanKeys?.includes(data.zmanKeys?.[i]??'')) : data.lessons;
  const count=Math.max(1,(e.rowsPerPage??3)-fewer);
  // Scrolling, every row is on the track, each the height a page would give it; paging, a page at a time.
  const scrolling = Boolean(e.scroll) && rows.length > count;
  // Pages as even as they can be: 13 times on pages of 6 were 6, 6 and a lone 1.
  const pages = Math.max(1, Math.ceil(rows.length / count));
  const per = Math.ceil(rows.length / pages);
  // "הבא בתור": the earliest row whose time is not over, marked as the part says; the moment it is over, the one after it.
  const mark = e.nextMark ?? DEFAULT_NEXT_MARK;
  // Tomorrow's zmanim (Shabbat's on Friday night) are all still to come.
  const nowMin = e.binding === 'zmanim' && data.zmanimTomorrow ? 0 : jerusalemMinutes(data.now);
  const next = mark.shape === 'none' ? -1 : nextRow(rows.map(r => r[1]), nowMin);
  // Held in the editor: the page of "הבא", turned by hand (listPaging.ts).
  const page = scrolling ? 0 : listPage(pages, per, next, data.now, paging, pace ?? e.pageSeconds ?? 15);
  // What is over, faded - its own setting, apart from the mark (nextMark.ts fadesPast).
  // ...unless the board keeps what has passed in the colour of the rest (TvConfig.keepPast).
  const dim = !data.keepPast && fadesPast(mark);
  /**
   * A list the gabbai centred (align "center"): a small table in the middle
   * of the frame - the names in a column, the times in a column beside them -
   * and "הבא" marked across that table alone, not a band across the whole
   * frame with the name far from its time (the day's zmanim in a Chanukah
   * kit, 6.12.2026).
   */
  const compact = e.align === 'center' && e.binding !== 'lessons';
  const list = <FitList fit={!scrolling} fitKey={`${page}|${next}|${rows.length}|${e.fontSize}|${e.font}|${count}`} onFloor={count > 1 ? () => setFewer((f) => f + 1) : undefined} binding={e.binding} style={{ ...style, display: 'flex', flexDirection: 'column', ...(scrolling ? { height: 'auto' } : {}), ...(compact ? { width: 'fit-content', maxWidth: '100%', marginInline: 'auto' } : {}) }}>
    {(scrolling ? rows : rows.slice(page * per, page * per + per)).map((row, i) => { const [label,time]=row; const at = scrolling ? i : page * per + i; const isNext = at === next; const key=e.binding==='zmanim'?data.zmanKeys?.[data.zmanim!.indexOf(row)]:undefined; return <div key={key??i} data-zman={key} data-next={isNext || undefined} className={deadlines.some(a=>a.event===key)?'tv-zman-warning':undefined} style={{ flex: scrolling ? `0 0 ${e.height / count}cqh` : `0 0 ${100/count}%`, ...(scrolling ? {} : { minHeight: 0, fontSize: 'calc(1em * var(--row-fit, 1))' }), display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: compact ? '2.5cqw' : '1cqw', lineHeight: 1.2, position: 'relative', ...(isNext ? nextRowStyle(mark, e.color) : dim && rowPast(time, nowMin) ? { opacity: pastOpacity(mark) } : {}) }}>
      {isNext && mark.shape === 'badge' && <span data-next-badge style={{ flexShrink: 0, background: tint(markColour(mark, e.color), markAlpha(mark)), color: inkOn(markColour(mark, e.color)), borderRadius: '0.6cqh', padding: '0 0.6cqw', fontSize: '.6em', lineHeight: 1.5 }}>הבא</span>}
      {isNext && mark.shape === 'dot' && <span data-next-dot className="tv-next-dot" style={{ flexShrink: 0, width: '0.7em', height: '0.7em', borderRadius: '50%', background: tint(markColour(mark, e.color), markAlpha(mark)) }} />}
      {e.binding==='lessons' ? <><span style={{minWidth:0}}>{label.split(' · ')[0]}<small style={{display:'block',fontSize:'.72em',fontWeight:e.weight==='black'?700:400,marginTop:'.4cqh'}}>{label.split(' · ').slice(1).join(' · ')}</small></span><span style={{flexShrink:0,textAlign:'left'}}><b dir="ltr">{time.split(' · ')[0]}</b><small style={{display:'block',fontSize:'.65em',fontWeight:e.weight==='black'?700:400}}>{time.split(' · ').slice(1).join(' · ')}</small></span></> : <>{wraps(e) ? <span style={{ flex: compact ? '0 1 auto' : '1 1 auto', minWidth: 0, overflowWrap: 'anywhere', lineHeight: 1.1 }}>{label}</span> : <FitLabel text={label} grow={!compact} />}<b dir="ltr" style={{ whiteSpace: 'nowrap' }}>{time}</b></>}
    </div>;})}
    {!rows.length && <span style={{ margin: 'auto', fontSize: '.65em' }}>{e.binding==='zmanim'?'לא נבחרו זמני יום':`לא הוגדרו ${e.binding === 'prayers' ? 'תפילות להיום' : 'שיעורים להיום'}`}</span>}
  </FitList>;
  return scrolling ? <Scrolling mode={e.scroll!}>{list}</Scrolling> : list;
}

/**
 * What a frame that takes turns has to show now, each with its place among
 * the turns as written. With `empties`, what has nothing to say is passed
 * over - no "אין הודעות כרגע" half the time - and its heading, which carries
 * the same, goes by the same list, so the two never part.
 */
function turnsNow(bindings: ElementBinding[], data: ElementData | undefined, empties: BoardElement['empties']) {
  const all = bindings.map((binding, at) => ({ binding, at }));
  if (!empties || !data) return all;
  const bare: Partial<Record<ElementBinding, boolean>> = {
    announcements: data.hasNotices === false, prayers: !data.prayers.length, lessons: !data.lessons.length,
    fast: !data.fast?.length, occasionText: !data.occasionText, shabbatTimes: !data.shabbat?.length, shabbatDay: !data.shabbat?.length,
  };
  const full = all.filter((t) => !bare[t.binding]);
  return full.length ? (empties === 'instead' ? full.slice(0, 1) : full) : all.slice(0, 1);
}

/**
 * Names with all their times beside them, a fine line between one and the
 * next - the prayers a line for each, a fast's start and end - all together,
 * made smaller to fit. The earliest time not yet over is marked as the part
 * says ("הבא בתור"); what is over is faded unless the board keeps it.
 */
function TimeLines({ lines, e, empty }: { lines: PrayerGroup[]; e: BoardElement; empty: string }) {
  const data = useContext(Context)!;
  const ref = useFitText<HTMLDivElement>(`${JSON.stringify(lines)}|${e.fontSize}|${e.font}|${e.weight}`);
  const nowMin = jerusalemMinutes(data.now);
  const mark = e.nextMark ?? DEFAULT_NEXT_MARK;
  // The coming day's times (Shabbat morning's on Friday night) count from tomorrow: after tonight's, never over.
  const minutes = lines.flatMap((l) => l.times.map((t) => { const m = t.cancelled ? null : rowMinutes(t.time); return m === null ? null : m + (t.tomorrow ? 1440 : 0); }));
  const next = mark.shape === 'none' || e.binding !== 'prayers' ? -1 : minutes.reduce<number>((best, m, i) => (m !== null && m >= nowMin && (best < 0 || m < minutes[best]!) ? i : best), -1);
  const dim = !data.keepPast && e.binding === 'prayers' && fadesPast(mark);
  const narrow = e.width < 16;
  let at = -1;
  return (
    <div ref={ref} data-content-binding={e.binding} data-by-line dir="rtl" style={{ width: '100%', height: '100%', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'space-evenly', lineHeight: 1.25, ...textLook(e), fontSize: `calc(${e.fontSize}cqh * var(--fit, 1))` }}>
      {lines.map((l, i) => (
        // In a narrow frame (an arch) the name stands over its times; in a wide one, beside them.
        <div key={i} style={{ display: 'flex', ...(narrow ? { flexDirection: 'column', alignItems: 'stretch', gap: '0.1em' } : { alignItems: 'baseline', justifyContent: 'space-between', gap: '0.8em' }), padding: '0.3em 0', ...(i ? { borderTop: `0.14cqh solid ${tint(e.color, 0.35)}` } : {}) }}>
          {/* A long name breaks into lines in a narrow frame ("סוף זמן ק״ש מג״א" in an arch), its time beside it. */}
          <span style={{ flex: '0 1 auto', minWidth: '4em', overflowWrap: 'normal' }}>{l.label}</span>
          {/* In columns against the far edge, as many as the frame has room for: the times of one prayer stand under those of another. */}
          <span style={l.times.every((t) => /^[\d:—-]+$/.test(t.time))
            ? { flex: '1 1 0', display: 'grid', gridTemplateColumns: 'repeat(auto-fit, 3.2em)', justifyContent: narrow ? 'start' : 'end', justifyItems: 'center', minWidth: '3.2em' }
            : { flex: '1 1 0', minWidth: 0, textAlign: 'left' }}>
            {l.times.map((t, k) => {
              at += 1;
              const isNext = at === next;
              return (
                <b key={k} dir={/^[\d:—-]+$/.test(t.time) ? 'ltr' : undefined} data-next={isNext || undefined} style={{ padding: '0 0.2em', borderRadius: '0.25em', whiteSpace: /^[\d:—-]+$/.test(t.time) ? 'nowrap' : 'normal', fontVariantNumeric: 'tabular-nums', ...(t.cancelled ? { textDecoration: 'line-through', opacity: 0.55 } : isNext ? { background: tint(markColour(mark, e.color), markAlpha(mark)), ...(mark.shape === 'fill' ? {} : { color: inkOn(markColour(mark, e.color)) }) } : dim && !t.tomorrow && rowPast(t.time, nowMin) ? { opacity: pastOpacity(mark) } : {}) }}>{t.time}</b>
              );
            })}
          </span>
        </div>
      ))}
      {!lines.length && <span style={{ margin: 'auto', fontSize: '.65em' }}>{empty}</span>}
    </div>
  );
}

/**
 * A list's rows, all inside the frame (useFitList): a row that would run out
 * of its share - the "הבא" row, a long name - made smaller, that row alone.
 * A list that scrolls is not fitted: it moves instead.
 */
function FitList({ fit, fitKey, onFloor, binding, style, children }: { fit: boolean; fitKey: string; onFloor?: () => void; binding?: string; style: CSSProperties; children: ReactNode }) {
  const ref = useFitList<HTMLDivElement>(fitKey, fit, onFloor);
  return <div ref={ref} data-content-binding={binding} dir="rtl" style={style}>{children}</div>;
}

/**
 * Live words broken into lines - what the prayer adds, the name, the day -
 * made smaller until they fit the box, never cut at its edge: the gabbai
 * does not write them, so cannot shorten them (useFitText). The gabbai's
 * own wrapped text stays at its size (WrapText), and the editor warns.
 */
function FitWrap({ binding, text, e, lineHeight }: { binding?: string; text: string; e: BoardElement; lineHeight: number }) {
  const ref = useFitText<HTMLDivElement>(`${text}|${e.fontSize}|${e.font}|${e.weight}`);
  return (
    <div
      ref={ref}
      data-content-binding={binding}
      data-wrap="true"
      dir="rtl"
      style={{ width: '100%', height: '100%', display: 'grid', alignItems: 'center', justifyItems: 'stretch', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflow: 'hidden', lineHeight, ...textLook(e), fontSize: `calc(${e.fontSize}cqh * var(--fit, 1))` }}
    >
      {text}
    </div>
  );
}

/**
 * The notices in a frame of their own, whole and inside it: all together,
 * made smaller to fit; when they do not fit even so, one at a time, in turns;
 * and one that is still too long for its frame moves up slowly (AutoScroll)
 * rather than being cut at the edge. A long notice in a kit's small panel ran
 * out of it (all the kits, 7.12.2026).
 */
function Notices({ text, e, binding = 'announcements', pace, split = /\n\n/ }: { text: string; e: BoardElement; binding?: 'announcements' | 'footer'; split?: RegExp; pace?: number }) {
  const data = useContext(Context);
  const notices = text.split(split);
  const [paged, setPaged] = useState<string | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const turn = paged === text && notices.length > 1 && data ? turnOf(notices.length, pace ?? data.turnSeconds ?? 20, data.now) : -1;
  const shown = turn >= 0 ? notices[turn] : text;
  if (moving === shown) {
    return (
      <OverflowContext.Provider value={{ mode: 'pause', speed: 'slow', still: false }}>
        <AutoScroll>
          <div data-content-binding={binding} dir="rtl"style={{ whiteSpace: 'pre-wrap', lineHeight: 1.4, ...textLook(e), fontSize: `${e.fontSize * 0.6}cqh` }}>{shown}</div>
        </AutoScroll>
      </OverflowContext.Provider>
    );
  }
  return <FitBlock key={shown} binding={binding} text={shown} e={e} onSpill={() => (turn < 0 && notices.length > 1 ? setPaged(text) : setMoving(shown))} />;
}

/**
 * The menorah's flames, lit by the day (chanukiah.ts): drawn over the cups of
 * the gold menorah painted unlit in "חנוכה — חנוכיית זהב". The part's box is
 * the strip of the picture over the cups (670-1250 x 600-720 of its
 * 1920 x 1080), so the flames are placed in the picture's own pixels; the
 * board and the picture are both 16:9, so nothing is stretched.
 */
/**
 * Each painted menorah's cups, in its picture's own pixels; the part's box is
 * iew of that picture. The part's text names the menorah ("pearl"); none,
 * the gold one of "חנוכיית זהב".
 */
const MENORAHS = {
  gold: { view: '670 600 580 120', cups: [684, 750, 815, 882, 1037, 1104, 1170, 1236], candle: { base: 716, height: 46, width: 15 }, shamash: { x: 960, base: 689, height: 56, width: 17 } },
  // "חנוכה — צדפים ומדליון" (1536 x 864): the cups in the medallion.
  pearl: { view: '110 170 500 120', cups: [131, 187.5, 244, 301, 416.5, 472.5, 529, 585], candle: { base: 279, height: 38, width: 12 }, shamash: { x: 359, base: 229, height: 44, width: 13 } },
} as const;
function Flame({ x, base, height, width, delay }: { x: number; base: number; height: number; width: number; delay: number }) {
  const body = (h: number, w: number) => `M${x},${base - h} C${x + w * 0.62},${base - h * 0.5} ${x + w * 0.5},${base} ${x},${base} C${x - w * 0.5},${base} ${x - w * 0.62},${base - h * 0.5} ${x},${base - h} Z`;
  // A live flame, not a still one (the gabbai, 7.12.2026): it sways, licks upward, its core flickers and
  // its glow breathes - each on a beat of its own and each candle out of step with the others (tv.css).
  const beat = (s: number) => `${(s * (1 + ((delay * 7) % 1) * 0.35)).toFixed(2)}s`;
  const late = `-${delay.toFixed(2)}s`;
  return (
    <g>
      <ellipse className="tv-flame-glow" style={{ animationDuration: beat(1.7), animationDelay: late }} cx={x} cy={base - height * 0.42} rx={height * 0.95} ry={height * 1.05} fill="url(#tv-flame-glow)" />
      <g className="tv-flame" style={{ animationDuration: beat(2.3), animationDelay: late }}>
        <g className="tv-flame-lick" style={{ animationDuration: beat(0.62), animationDelay: late }}>
          <path d={body(height, width)} fill="url(#tv-flame-body)" />
          <path className="tv-flame-core" style={{ animationDuration: beat(0.43), animationDelay: late }} d={body(height * 0.5, width * 0.5)} fill="#fffdf2" />
        </g>
        <ellipse cx={x} cy={base - 2} rx={width * 0.22} ry={3} fill="#5a7bd8" opacity={0.55} />
      </g>
    </g>
  );
}
/** "נר רביעי" - the night's candle by name, turning with the menorah at sunset (chanukahNight). */
function ChanukahNight({ e, now }: { e: BoardElement; now: Date }) {
  return <FitLine binding="chanukahNight" text={chanukahNightName(chanukahCandles(useHebrewDay(now).prayerDate))} e={e} />;
}
function Chanukiah({ now, menorah }: { now: Date; menorah?: string }) {
  const m = MENORAHS[menorah === 'pearl' ? 'pearl' : 'gold'];
  const count = chanukahCandles(useHebrewDay(now).prayerDate);
  const lit = litCandles(count);
  return (
    <svg data-content-binding="chanukiah" data-candles={count} viewBox={m.view} preserveAspectRatio="none" width="100%" height="100%" style={{ overflow: 'visible', display: 'block' }} aria-label={count ? `${count} נרות ושמש` : 'החנוכייה כבויה'}>
      <defs>
        <radialGradient id="tv-flame-glow">
          <stop offset="0" stopColor="#ffd27a" stopOpacity="0.55" />
          <stop offset="0.45" stopColor="#ffb84a" stopOpacity="0.2" />
          <stop offset="1" stopColor="#ffb84a" stopOpacity="0" />
        </radialGradient>
        <linearGradient id="tv-flame-body" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ff9a1f" />
          <stop offset="0.45" stopColor="#ffd24a" />
          <stop offset="1" stopColor="#fff6c8" />
        </linearGradient>
      </defs>
      {count > 0 && <Flame x={m.shamash.x} base={m.shamash.base} height={m.shamash.height} width={m.shamash.width} delay={0.3} />}
      {m.cups.map((x, i) => lit[i] && <Flame key={x} x={x} base={m.candle.base} height={m.candle.height} width={m.candle.width} delay={(i * 0.37) % 1.4} />)}
    </svg>
  );
}

/**
 * One of the occasion's pictures in its frame, in turn (occasionPictures):
 * whole - a photo taken upright is not cut to fill a wide frame - over a
 * softened copy of itself, so the frame is never left with bare sides. Each
 * comes in with a short fade.
 */
function PictureTurn({ group }: { group: PictureSize[] }) {
  // A short film: the whole of it, silent, round and round, on black (media.ts).
  if (group[0].video)
    return (
      <div data-content-binding="occasionPictures" data-picture-video className="tv-picture-turn" style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#000' }}>
        <video src={group[0].src} autoPlay muted loop playsInline preload="auto" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
      </div>
    );
  const back = <img src={group[0].src} alt="" aria-hidden style={{ position: 'absolute', inset: '-6%', width: '112%', height: '112%', objectFit: 'cover', filter: 'blur(2.5cqh) brightness(0.55)' }} />;
  if (group.length === 1)
    return (
      <div data-content-binding="occasionPictures" className="tv-picture-turn" style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#000' }}>
        {back}
        <img src={group[0].src} alt="" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />
      </div>
    );
  // Upright photos side by side, each in a small gilded frame of its own (pictureGroups.ts).
  return (
    <div data-content-binding="occasionPictures" data-pictures-together={group.length} className="tv-picture-turn" style={{ position: 'relative', width: '100%', height: '100%', overflow: 'hidden', background: '#000' }}>
      {back}
      <div style={{ position: 'absolute', inset: 0, display: 'flex', justifyContent: 'center', alignItems: 'stretch', gap: '1cqw', padding: '1.4cqh 1cqw', boxSizing: 'border-box' }}>
        {group.map((p) => (
          <div key={p.src} style={{ height: '100%', aspectRatio: String(p.ratio ?? 0.5625), maxWidth: `calc((100% - ${group.length - 1}cqw) / ${group.length})`, flex: '0 1 auto', boxSizing: 'border-box', border: '0.45cqh solid #d9b765', borderRadius: '0.6cqh', boxShadow: '0 0 0 0.2cqh #6b4a12, 0 0.6cqh 1.6cqh rgba(0, 0, 0, 0.6)', overflow: 'hidden', background: '#000' }}>
            <img src={p.src} alt="" style={{ display: 'block', width: '100%', height: '100%', objectFit: 'cover' }} />
          </div>
        ))}
      </div>
    </div>
  );
}

/** Each picture's width over its height, once loaded - kept, so a picture is measured once. */
const PICTURE_RATIOS = new Map<string, number>();
function usePictureRatios(pics: string[]): PictureSize[] {
  const [, redraw] = useState(0);
  useEffect(() => {
    let live = true;
    for (const src of pics) {
      if (PICTURE_RATIOS.has(src)) continue;
      // A film is shown alone, whatever its shape: nothing to measure.
      if (isVideo(src)) {
        PICTURE_RATIOS.set(src, 16 / 9);
        continue;
      }
      const img = new Image();
      img.onload = () => {
        if (img.naturalWidth && img.naturalHeight) PICTURE_RATIOS.set(src, img.naturalWidth / img.naturalHeight);
        if (live) redraw((n) => n + 1);
      };
      img.src = src;
    }
    return () => { live = false; };
  }, [pics.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps
  return pics.map((src) => ({ src, ratio: (isVideo(src) ? 16 / 9 : PICTURE_RATIOS.get(src)) ?? null, ...(isVideo(src) ? { video: true } : {}) }));
}

/**
 * The turn each set of pictures is at, kept between its showings: a page of
 * pictures shown for a glance between the times (5 seconds after 20) shows
 * the next ones each time it comes round, not whichever the clock lands on.
 */
const PICTURE_TURN = new Map<string, number>();
function PictureTurns({ pics, frame, seconds }: { pics: string[]; frame: number; seconds: number }) {
  const sizes = usePictureRatios(pics);
  // Until every picture is measured, one at a time as before: the groups are not reshuffled under the eye.
  const groups = sizes.every((p) => p.ratio !== null) ? pictureGroups(sizes, frame) : sizes.map((p) => [p]);
  const set = pics.join('|');
  const [turn, setTurn] = useState(() => {
    const next = (PICTURE_TURN.get(set) ?? -1) + 1;
    PICTURE_TURN.set(set, next);
    return next;
  });
  useEffect(() => {
    const id = window.setInterval(() => setTurn((t) => {
      PICTURE_TURN.set(set, t + 1);
      return t + 1;
    }), Math.max(3, seconds) * 1000);
    return () => window.clearInterval(id);
  }, [set, seconds]);
  const group = groups[turn % groups.length];
  return <PictureTurn key={group.map((p) => p.src).join('|')} group={group} />;
}

/**
 * The board's own scrolling (AutoScroll), in the way this frame asked for -
 * whatever the board's "כשהתוכן לא נכנס" says, at the board's speed. It
 * moves only what does not fit; content that fits stands still.
 */
function Scrolling({ mode, children }: { mode: ElementScroll; children: ReactNode }) {
  const ctx = useContext(OverflowContext);
  return (
    <OverflowContext.Provider value={{ ...ctx, mode }}>
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column' }}>
        <AutoScroll>{children}</AutoScroll>
      </div>
    </OverflowContext.Provider>
  );
}

/** Where a line stands across its box: the part's alignment, centred by default. */
const justify = (e: BoardElement) => (e.align && e.align !== 'center' ? e.align : 'center');

/** One line, made smaller until it fits across its box. */
export function FitLine({ binding, text, e, floor }: { binding?: string; text: string; e: BoardElement; floor?: number }) {
  const ref = useFitLine<HTMLDivElement>(`${text}|${e.font}|${e.weight}|${e.italic}`, 1, lineFloor(e.fontSize, floor));
  return (
    <div
      ref={ref}
      data-content-binding={binding}
      dir="rtl"
      style={{ width: '100%', height: '100%', display: 'grid', alignItems: 'center', justifyItems: justify(e), whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', lineHeight: 1.2, ...textLook(e), fontSize: `calc(${e.fontSize}cqh * var(--fit, 1))` }}
    >
      {text}
    </div>
  );
}

/**
 * Text at its own size, broken into lines where it is long - never made
 * smaller by itself. What does not fit is cut at the frame's edge.
 */
export function WrapText({ binding, text, e, lineHeight }: { binding?: string; text: ReactNode; e: BoardElement; lineHeight: number }) {
  const ref = useOverflowMark<HTMLDivElement>(`${typeof text === 'string' ? text : ''}|${e.fontSize}|${e.font}`);
  return (
    <div
      ref={ref}
      data-content-binding={binding}
      data-wrap="true"
      dir="rtl"
      style={{ width: '100%', height: '100%', display: 'grid', alignItems: 'center', justifyItems: 'stretch', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere', overflow: 'hidden', lineHeight, ...textLook(e), fontSize: `${e.fontSize}cqh` }}
    >
      {text}
    </div>
  );
}

/**
 * Paragraphs - the notices, the day's line - shrunk until they fit the box,
 * as the notice cards of the ordinary board are. A long notice used to run
 * out of its frame and over the part below it.
 */
function FitBlock({ binding, text, e, onSpill }: { binding: string; text: string; e: BoardElement; onSpill?: () => void }) {
  const ref = useFitText<HTMLDivElement>(`${text}|${e.font}|${e.weight}`);
  // Still taller than its box at the smallest size: told, so the notices can take turns or move (Notices).
  useEffect(() => {
    const el = ref.current;
    if (!el || !onSpill) return;
    const check = () => { if (el.scrollHeight - el.clientHeight > 1) onSpill(); };
    check();
    void document.fonts?.ready.then(check).catch(() => {});
  });
  return (
    <div
      ref={ref}
      data-content-binding={binding}
      dir="rtl"
      style={{ width: '100%', height: '100%', display: 'grid', alignItems: 'center', justifyItems: 'stretch', whiteSpace: 'pre-wrap', overflow: 'hidden', lineHeight: 1.4, ...textLook(e), fontSize: `calc(${e.fontSize}cqh * var(--fit, 1))` }}
    >
      {text}
    </div>
  );
}

/**
 * A row's name on one line: "סוף זמן קריאת שמע מגן אברהם" broke in two in a
 * narrow arch, and the rows stood uneven. A long one is made smaller - that
 * row alone - down to the floor of useFitLine, and only then ended with "...".
 */
function FitLabel({ text, grow = true }: { text: string; grow?: boolean }) {
  const ref = useFitLine<HTMLSpanElement>(text, 0);
  return (
    <span ref={ref} style={{ flex: grow ? '1 1 auto' : '0 1 auto', minWidth: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', fontSize: 'calc(1em * var(--fit, 1))' }}>
      {text}
    </span>
  );
}

/**
 * A text of the gabbai's own (a heading, a line written by hand): broken into
 * lines at its size, or on one line made smaller to fit - as its "גלישת
 * שורות" says. A heading that takes turns shows the words whose turn it is.
 */
export function PlainText({ e }: { e: BoardElement }) {
  const data = useContext(Context);
  const words = e.alternateTexts;
  // A heading that knows its frame's contents passes over an empty one with them.
  const shown = words && (e.empties && e.alternates?.length === words.length ? turnsNow(e.alternates, data, e.empties).map((t) => words[t.at]) : words);
  const text = shown ? shown[data ? turnOf(shown.length, data.turnSeconds ?? e.alternateSeconds, data.now) : 0] : e.text;
  return wraps(e) ? <WrapText text={text} e={e} lineHeight={1.25} /> : <FitLine text={text} e={e} />;
}

/**
 * Text broken into lines that runs past the bottom of its box is cut there, on
 * purpose (it is never made smaller unasked) - so it says so: `data-overflow`
 * holds how much taller the box would have to be, for the editor to warn and
 * offer to make it so (ElementTextTools). Nothing on the wall reads it.
 */
function useOverflowMark<T extends HTMLElement>(key: unknown) {
  const ref = useRef<T>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const mark = () => {
      const ratio = el.clientHeight > 0 ? el.scrollHeight / el.clientHeight : 1;
      if (ratio > 1.02) el.dataset.overflow = ratio.toFixed(3);
      else delete el.dataset.overflow;
    };
    mark();
    void document.fonts?.ready.then(mark).catch(() => {});
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(mark);
    observer.observe(el);
    return () => observer.disconnect();
  }, [key]);
  return ref;
}
