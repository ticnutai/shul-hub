import type { BoardSlide } from './useBoardData';
import { prayerLabel } from '@/community/lib/data';
import type { TvConfig } from './config';
import { formatTime, ZMAN_DISPLAY_LABELS, ZMAN_DISPLAY_KEYS, type Zmanim } from '@/community/lib/zmanim';
import { amudYomi, dafYomi, weeklyParasha, seasonalPrayers } from './learning';
import { dayTitleOn, holyDayEnd, specialZmanim } from '@community/lib/specialDays';
import { jerusalemDateKey, jerusalemWeekday } from '@community/lib/minyan-time';
import { torahReadingOn } from './torahReading';
import { hebrewDayAt } from './hebrewDay';

/** Each of the prayer's additions whole on its line: a part that breaks into lines breaks only between them ("ותן טל ומטר / לברכה" was one), the dot staying at the end of its line. */
const keepTogether = (line: string) => line.split(' · ').map((s) => s.replace(/ /g, '\u00a0')).join('\u00a0· ');

export interface PrayerGroup { label: string; times: { time: string; cancelled?: boolean; /** The coming day's (Shabbat morning's on Friday night): not over, and after tonight's. */ tomorrow?: boolean }[] }
export interface ElementData { now: Date; shabbat?: [string, string][]; shabbatTitle?: string; prayers: [string, string][]; lessons: [string, string][]; title?: string; date?: string; occasion?: string; zmanim?: [string,string][]; zmanKeys?: string[]; hiddenZmanKeys?: string[]; parasha?:string; dafYomi?:string; amudYomi?:string; seasonal?:string; footer?: string; logos?: {url:string;name:string}[]; announcements?: string;
  /** The prayers, a line for each with all its times (a part's `byPrayer`). */
  prayerGroups?: PrayerGroup[];
  /** The zmanim listed are tomorrow's (Shabbat's, from candle lighting on Friday): none of them is over yet. */
  zmanimTomorrow?: boolean;
  /** The fast's start and end, on a fast and on the evening before it; its times as the gabbai wrote them on the occasion, where he did. */
  fast?: PrayerGroup[];
  /** The words the gabbai wrote on the occasions on now (a Shabbat's "בואי בשלום"). */
  occasionText?: string;
  /** Whether there is a notice now: a frame that takes turns passes over the notices when there is none. */
  hasNotices?: boolean;
  /** The pictures uploaded to the occasions on now (their own, not the built-in styles): a gallery page's (occasionPictures). */
  occasionPictures?: string[];
  /** The synagogue's signature (signature.ts), for the rabbi's card set into a page (rabbiCard). */
  signature?: TvConfig['signature'];
  /** What has passed keeps the colour of the rest, in every list (TvConfig.keepPast). */
  keepPast?: boolean;
  /** How often the content inside every frame turns, when the board sets it (TvConfig.turnSeconds). */
  turnSeconds?: number | null;
  /** This Shabbat's start and end, each on its own line (a plaque of its own in a Shabbat kit). */
  shabbatIn?: string; shabbatOut?: string }
/**
 * When the fast of `day` begins and ends. A time the gabbai wrote on the
 * occasion ("סיום הצום 16:53", from the synagogue's own notice) stands in
 * place of the worked out one, with his words.
 */
export function fastTimes(day: Date, z: Zmanim, items: { kind: string; label: string; value: string }[] = []): PrayerGroup[] {
  const special = specialZmanim(day, z);
  const written = (re: RegExp) => items.find((i) => i.kind === 'time' && re.test(i.label));
  return ([['fast_start', 'תחילת הצום', /תחילת|כניסת/], ['fast_end', 'סיום הצום', /סיום|סוף|פתיחת|צאת/]] as const).flatMap(([key, label, re]) => {
    const own = written(re);
    const time = own?.value ?? formatTime(special.find((s) => s.key === key)?.time ?? null);
    return own || special.some((s) => s.key === key && s.time) ? [{ label: own?.label || label, times: [{ time }] }] : [];
  });
}
/**
 * This Shabbat - today's on Shabbat, else the coming one: its start (Friday's
 * candle lighting), its end, the last time for the Shema, the parasha and the
 * haftarah - worked out anew every week, nothing typed.
 */
export function shabbatInfo(now: Date, zmanimOn: (d: Date) => Zmanim, items: { kind: string; label: string; value: string }[] = []): { title: string; rows: [string, string][] } {
  // Its start and end as the synagogue's own timetable has them, where it wrote them on the day's occasion (נתיב מאיר, 17.12.2026): a minute apart from the worked out ones.
  const written = (re: RegExp) => items.find((i) => i.kind === 'time' && re.test(i.label))?.value;
  const sat = new Date(now.getTime() + ((6 - jerusalemWeekday(now) + 7) % 7) * 86_400_000);
  const fri = new Date(sat.getTime() - 86_400_000);
  const z = zmanimOn(sat);
  const parasha = weeklyParasha(sat);
  const haftarah = torahReadingOn(sat)?.haftarah;
  return {
    title: ['שבת קודש', parasha].filter(Boolean).join(' · '),
    rows: [
      ['כניסת השבת', written(/כניסת|הדלקת/) ?? formatTime(zmanimOn(fri).candle)],
      ['יציאת השבת', written(/צאת|יציאת|מוצאי/) ?? formatTime(holyDayEnd(z))],
      ['סוף זמן ק״ש מג״א', formatTime(z.sof_zman_shma_mga72)],
      ['סוף זמן ק״ש גר״א', formatTime(z.sof_zman_shma)],
      ...(parasha ? [['פרשת השבוע', parasha.replace(/^פרשת\s+/, '')] as [string, string]] : []),
      ...(haftarah ? [['הפטרה', haftarah] as [string, string]] : []),
    ],
  };
}

export function elementData(slides: BoardSlide[], now: Date, context?: {config:TvConfig; name:string; zmanim:Zmanim; zmanimOn?: (d: Date) => Zmanim; endMinutes?: number}): ElementData {
  // An occasion that holds the board carries the day's prayers and shiurim it put aside (useBoardData's withOccasions).
  const flat = (s: BoardSlide[]): BoardSlide[] => s.flatMap(x => x.kind === 'composed' ? flat(x.parts.flatMap(p => p.slide ? [p.slide] : [])) : x.kind === 'occasion' && x.content ? [x, ...x.content] : [x]);
  const seen = new Set<string>();
  const prayers: [string, string][] = [], lessons: [string, string][] = [];
  const groups = new Map<string, { label: string; only: string; times: PrayerGroup['times'] }>();
  // A minyan's name without what only tells it from its fellows ("מנחה ב'", "ערבית 22:30"): those go on one line; "מנחה גדולה" and "מנחה קטנה" each on their own.
  const kind = (label: string) => label.replace(/(\s+[א-ת]['׳]?|[\s:]*\d{1,2}:\d{2})\s*$/, '').trim();
  for (const s of flat(slides)) {
    if (s.kind === 'prayer' && s.isToday !== false) for (const r of s.rows) {
      if(context?.config.hidden.includes(`minyan:${r.minyan.id}`)) continue;
      if (seen.has(r.minyan.id)) continue; seen.add(r.minyan.id);
      prayers.push([[r.minyan.label || prayerLabel(s.subcategories, r.minyan.prayer), r.note].filter(Boolean).join(' · '), r.cancelled ? 'בוטל' : r.time]);
      const name = prayerLabel(s.subcategories, r.minyan.prayer);
      // A name that only says when it is - "מנחה 10 דקות לפני השקיעה", "ערבית: בשקיעה" - is the prayer's own line, its time with the rest.
      const rest = (r.minyan.label || '').startsWith(name) ? r.minyan.label.slice(name.length) : null;
      const own = rest !== null && /^\s*:?\s*(\d+\s*דק|ב?שקיעה|ב?צאת|לפני|אחרי)/.test(rest) ? name : kind(r.minyan.label || name);
      const key = own === name || !own ? r.minyan.prayer : `${r.minyan.prayer}|${own}`;
      const group = groups.get(key) ?? { label: key === r.minyan.prayer ? name : own, only: r.minyan.label, times: [] };
      group.times.push({ time: r.time, ...(r.cancelled ? { cancelled: true } : {}), ...(s.tomorrow ? { tomorrow: true } : {}) });
      groups.set(key, group);
    }
    if (s.kind === 'shiurim') for (const r of s.items) {
      if (seen.has(`lesson:${r.id}`)) continue; seen.add(`lesson:${r.id}`);
      lessons.push([[r.title, r.teacher].filter(Boolean).join(' · '), r.time_text || '']);
    }
  }
  const config=context?.config;
  // From candle lighting on Friday the Shabbat room's "זמני היום" are Shabbat's own - its morning, not the evening that is over -
  // and on Shabbat there is no candle lighting to show (the gabbai, 17.12.2026).
  const holyEve=flat(slides).find((x)=>x.kind==='occasion'&&x.page.main.occasion.window==='holy'&&jerusalemDateKey(x.page.main.date)>jerusalemDateKey(now));
  const dayZmanim=holyEve?.kind==='occasion'&&context?.zmanimOn?context.zmanimOn(holyEve.page.main.date):context?.zmanim;
  const saturday=holyEve!==undefined||new Intl.DateTimeFormat('en-US',{timeZone:'Asia/Jerusalem',weekday:'short'}).format(now)==='Sat';
  const keys=ZMAN_DISPLAY_KEYS.filter(k=>!(saturday&&k==='candle'));
  const notices=flat(slides).flatMap(s=>s.kind==='announcements'?s.items:[]);
  // The date and the day's name turn at midnight; the parasha when Shabbat is out (hebrewDay.ts).
  const day=context?hebrewDayAt(now,context.zmanim,context.endMinutes??config?.shabbat.endMinutesAfterSunset):null;
  // The occasions' own pictures - uploaded, so https; "art:"/"style:" are the card's built-in drawings.
  const occasionPictures = [...new Set(flat(slides).flatMap((x) => (x.kind === 'occasion' ? [x.page.main, ...x.page.with].flatMap((a) => a.occasion.pictures) : [])).filter((p) => p.startsWith('https://')))];
  const occasionItems = flat(slides).flatMap((x) => (x.kind === 'occasion' ? [x.page.main, ...x.page.with].flatMap((a) => a.occasion.items) : []));
  return { now, prayers, lessons, occasionPictures, hasNotices: notices.length > 0,
    occasionText: occasionItems.filter((i) => i.kind === 'text').map((i) => [i.label, i.value].filter(Boolean).join('\n')).join('\n\n'),
    // A prayer said once goes by its own name ("מנחה ערבית צמוד"), the rest by the prayer's.
    prayerGroups: [...groups.values()].map((g) => ({ label: (g.times.length === 1 && g.only) || g.label, times: g.times })),
    ...(context ? { title:config?.texts['header.title']??context.name,
      date:`${day!.hebrew} · ${day!.weekday}`,
      // The day's special days in a line - Rosh Chodesh with its month and, on two days, which: "ראש חודש חשון · היום הראשון".
      // From nightfall the coming day's ("ראש חודש טבת · היום השני" on the evening of 30 Kislev), like the occasions themselves.
      occasion:dayTitleOn(day!.occasionDate),
      zmanim:keys.map(k=>[config?.texts[`zman.${k}`]??ZMAN_DISPLAY_LABELS[k],formatTime((dayZmanim??context.zmanim)[k])] as [string,string]),
      zmanKeys:[...keys],zmanimTomorrow:Boolean(holyEve&&context.zmanimOn),hiddenZmanKeys:keys.filter(k=>config?.hidden.includes(`zman.${k}`)),
      parasha:day!.parasha??undefined,dafYomi:`דף יומי: ${dafYomi(now)?.label??'—'}`,amudYomi:`עמוד יומי: ${amudYomi(now).label}`,seasonal:keepTogether(seasonalPrayers(day!.prayerDate).text),
      fast: fastTimes(day!.occasionDate, context.zmanimOn?.(day!.occasionDate) ?? context.zmanim, occasionItems),
      footer:[day!.parasha,`דף יומי: ${dafYomi(now)?.label??''}`,`עמוד יומי: ${amudYomi(now).label}`,seasonalPrayers(day!.prayerDate).text].filter(Boolean).join('   ·   '),
      logos:config?.logos.map(l=>({url:l.urlDark||l.url,name:l.name})),
      signature:config?.signature,
      keepPast:config?.keepPast,
      turnSeconds:config?.turnSeconds,
      ...(context.zmanimOn ? (() => { const s = shabbatInfo(now, context.zmanimOn!, occasionItems); return { shabbat: s.rows, shabbatTitle: s.title, shabbatIn: `כניסת השבת  ${s.rows[0][1]}`, shabbatOut: `צאת השבת  ${s.rows[1][1]}` }; })() : {}),
      announcements:notices.length?notices.map(a=>[a.title,a.body].filter(Boolean).join('\n')).join('\n\n'):'אין הודעות כרגע',
    }:{}),
  };
}
