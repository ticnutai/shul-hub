#!/usr/bin/env node
/**
 * tv-box.mjs — a command for a synagogue's TV box, from anywhere.
 *
 * The box asks the server every quarter of a minute for commands meant for it
 * (tv_box_commands; the app's BoxShell, 1.48+) and runs them through its own
 * command line - no shared network, no VPN. This writes one such command, as
 * the platform's administrator, and waits for what the box printed.
 *
 *   node scripts/tv-box.mjs list                              the screens, and whether each answers
 *   node scripts/tv-box.mjs <screen> "<command>"              run it, print the answer
 *   node scripts/tv-box.mjs <screen> board                    the board back in front (wakes the box too)
 *   node scripts/tv-box.mjs <screen> restart                  the box restarted
 *   node scripts/tv-box.mjs <screen> log                      the last commands sent to it and their answers
 *
 * <screen>: the start of its id, or its name ("מסך בית הכנסת"). A box runs
 * commands only after `node scripts/tv-control.mjs remote on` was done at it once.
 */
import { signIn, rows, url } from "./lib/admin.mjs";

const APP = "com.ticnutai.bsr3synagogue.tv";
const READY = {
  board: `input keyevent KEYCODE_WAKEUP; am start -n ${APP}/.MainActivity`,
  restart: "reboot",
  wake: "input keyevent KEYCODE_WAKEUP",
  home: "input keyevent KEYCODE_HOME",
  top: "dumpsys activity activities | grep -m1 topResumedActivity; dumpsys power | grep -m1 mWakefulness=",
};

const [target, ...rest] = process.argv.slice(2);
if (!target) {
  console.error('usage: node scripts/tv-box.mjs list | <screen> "<command>" | <screen> board|restart|wake|home|top|log');
  process.exit(1);
}
const headers = await signIn();
const devices = await rows(headers, "tv_devices?select=id,name,last_seen_at,app_version,community_id&order=last_seen_at.desc.nullslast");

if (target === "list") {
  for (const d of devices) console.log(`${d.id.slice(0, 8)}  ${d.name ?? ""}  | last seen ${d.last_seen_at ?? "never"} | app ${d.app_version ?? "?"}`);
  process.exit(0);
}

// A whole id is taken as it is: a screen not paired to a synagogue yet is in nobody's list.
const whole = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
const matches = whole ? [devices.find((d) => d.id === target) ?? { id: target, name: "(לא משויך)" }] : devices.filter((d) => d.id.startsWith(target) || d.name === target);
if (matches.length !== 1) {
  console.error(matches.length ? `"${target}" is ${matches.length} screens - use the start of the id:` : `no screen "${target}". The screens:`);
  for (const d of matches.length ? matches : devices) console.error(`  ${d.id.slice(0, 8)}  ${d.name ?? ""}`);
  process.exit(1);
}
const device = matches[0];

/**
 * The status to print. The server ends a command left waiting (expires_at), or taken and never answered (15
 * minutes after started_at), only when some box asks for its next commands - so a box that is off keeps its
 * last ones "pending" or "running" for good. Printed as the server would end them, without writing it back.
 */
const NO_ANSWER_MS = 15 * 60_000;
function shownStatus(c, now = Date.now()) {
  const expires = Date.parse(c.expires_at ?? "");
  if (c.status === "pending" && Number.isFinite(expires) && expires < now) return "expired";
  const started = Date.parse(c.started_at ?? "");
  if (c.status === "running" && Number.isFinite(started) && now - started > NO_ANSWER_MS) return "failed: no answer came back from the box";
  return c.status;
}

if (rest[0] === "log") {
  const log = await rows(headers, `tv_box_commands?select=id,command,status,exit_code,output,created_at,expires_at,started_at&device_id=eq.${device.id}&order=id.desc&limit=15`);
  for (const c of log.reverse()) console.log(`#${c.id} ${c.created_at.slice(0, 19)} [${shownStatus(c)}${c.exit_code === null ? "" : ` ${c.exit_code}`}] ${c.command}\n${(c.output ?? "").trimEnd().split("\n").map((l) => `    ${l}`).join("\n")}`);
  process.exit(0);
}

const command = READY[rest[0]] ?? rest.join(" ");
if (!command.trim()) {
  console.error("no command given");
  process.exit(1);
}

const res = await fetch(`${url}/rest/v1/tv_box_commands`, {
  method: "POST",
  headers: { ...headers, "Content-Type": "application/json", Prefer: "return=representation" },
  body: JSON.stringify({ device_id: device.id, command }),
});
if (!res.ok) {
  console.error(`the server refused the command (${res.status}): ${await res.text()}`);
  process.exit(1);
}
const [sent] = await res.json();
process.stderr.write(`#${sent.id} to "${device.name}" - waiting for the box`);

const deadline = Date.now() + 150_000;
// 'running' means the box took it (tv_box_next): it is up, online and listening - only not done yet.
let last = null;
while (Date.now() < deadline) {
  await new Promise((r) => setTimeout(r, 3000));
  process.stderr.write(".");
  const [now] = await rows(headers, `tv_box_commands?select=status,exit_code,output&id=eq.${sent.id}`);
  if (now) last = now.status;
  if (!now || now.status === "pending" || now.status === "running") continue;
  process.stderr.write("\n");
  if (now.output) process.stdout.write(now.output.endsWith("\n") ? now.output : `${now.output}\n`);
  if (now.status !== "done") console.error(`[${now.status}${now.exit_code === null ? "" : `, exit ${now.exit_code}`}]`);
  process.exit(now.status === "done" ? 0 : 1);
}
process.stderr.write("\n");
if (last === "running") {
  console.error(`the box took the command and has not finished it in two and a half minutes (it runs one at a time, up to 2 minutes each) - see the answer later: node scripts/tv-box.mjs ${device.id} log`);
} else {
  console.error("the box did not answer in two and a half minutes: it is off, has no internet, or commands from the server were never turned on at it");
}
process.exit(1);
