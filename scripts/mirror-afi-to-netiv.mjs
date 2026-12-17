#!/usr/bin/env node
/**
 * נתיב מאיר מקבל את התצוגה של אפי קפיטל (לבקשת המשתמש, 17.12.2026: תמיד מאפי לנתיב, לא הפוך).
 *
 * Not a rule of the board: a step run by hand each time Afi's board changes.
 * It writes a migration that gives נתיב מאיר Afi's whole look - the board,
 * its kits, the screen of every day - and keeps what is its own: its name,
 * its signature and logos, and its own dated days (its Shabbatot and fasts
 * with the times of its own timetable), each wearing the kit Afi wears that
 * day.
 *
 * Usage: node scripts/mirror-afi-to-netiv.mjs supabase/migrations/<stamp>_netiv_meir_mirror.sql
 */
import fs from "node:fs";
import { signIn, rows } from "./lib/admin.mjs";

const AFI = "c9a613bb-d253-4249-b91c-11dcc82fe649";
const NETIV = "95581032-ff2d-416d-9e36-68f857104999";
const OWN = ["texts", "signature", "logos"];
const out = process.argv[2];
if (!out) throw new Error("usage: mirror-afi-to-netiv.mjs <migration.sql>");

const h = await signIn({ json: true });
const read = async (c) => (await rows(h, `tv_config?select=config&community_id=eq.${c}`))[0].config;
const afi = await read(AFI);
const netiv = await read(NETIV);

// Afi's dated days carry Afi's own times: not copied. Netiv's carry Netiv's: kept, in the kit Afi wears that day.
const dated = (o) => o.when?.type === "date";
const afiOn = (date, kind) => {
  const own = afi.occasions.find((o) => dated(o) && o.when.date === date && o.enabled);
  if (own) return own.design;
  return afi.occasions.find((o) => o.id === kind)?.design ?? null;
};
const kindOf = (o) => (o.window === "holy" ? "shabbat" : /אסתר/.test(o.name) ? "cal:taanit_esther" : /טבת/.test(o.name) ? "cal:asara_btevet" : null);
const mine = netiv.occasions.filter(dated).map((o) => ({ ...o, design: afiOn(o.when.date, kindOf(o)) ?? o.design }));
/**
 * What נתיב מאיר shows otherwise than Afi, by the user's word - kept on every copy:
 *   17.12.2026: no "עמוד יומי" (Afi keeps it) - the daf yomi alone where the two take turns.
 */
const NO_AMUD = (e) => {
  if (e.binding === "amudYomi") return null;
  if (!e.alternates?.includes("amudYomi")) return e;
  const alternates = e.alternates.filter((b) => b !== "amudYomi");
  const { alternates: _a, alternateSeconds: _s, ...rest } = e;
  return alternates.length ? { ...rest, alternates, alternateSeconds: e.alternateSeconds } : rest;
};
const tweak = (els = []) => els.map(NO_AMUD).filter(Boolean);
const next = {
  ...afi,
  ...Object.fromEntries(OWN.map((k) => [k, netiv[k]])),
  elements: tweak(afi.elements),
  designs: (afi.designs ?? []).map((d) => (d.values?.elements ? { ...d, values: { ...d.values, elements: tweak(d.values.elements) } } : d)),
  occasions: [...mine, ...afi.occasions.filter((o) => !dated(o))],
};

const json = JSON.stringify(next);
if (json.includes("$mirror$")) throw new Error("the config holds the quoting mark");
fs.writeFileSync(
  out,
  `-- נתיב מאיר מקבל את התצוגה של אפי קפיטל, כל אחד עם המידע שלו (scripts/mirror-afi-to-netiv.mjs, ${new Date().toISOString().slice(0, 10)}).
-- נשמרים של נתיב מאיר: ${OWN.join(", ")}, והימים המתוארכים שלו (${mine.length}) - כל אחד בערכה שאפי לובש באותו יום.
update public.tv_config set config = $mirror$${json}$mirror$::jsonb, updated_at = now()
where community_id = '${NETIV}';
`,
);
console.log("written", out, "| occasions", next.occasions.length, "| own dated", mine.length, "|", mine.slice(0, 3).map((o) => `${o.when.date}:${o.design}`).join(" "));
