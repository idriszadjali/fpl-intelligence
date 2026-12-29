#!/usr/bin/env node
// Why did a regular miss a match? Writes absences.json, which the app reads by itself.
//   node tools/absences.mjs                 log today's FPL flags, settle what they explain, list what needs looking up
//   node tools/absences.mjs save answers.json   add looked-up reasons
// Public football data only. Nothing about the app's user goes in here.
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** Reasons that say nothing about his place in the team, so the app leaves the match out. */
export const ONE_OFF = ['illness', 'injury', 'suspension', 'personal'];
/** Reasons that do count: rested players can be rested again. */
export const COUNTS = ['rested', 'dropped', 'discipline', 'tactical'];
/** 'unknown', and players reported as still struggling, are looked up again on later runs, at most this many times. */
export const MAX_TRIES = 3;
const LOOK_BACK = 5; const KEEP_DAYS = 100;

export const startedMatch = (r) => r.starts > 0 || r.minutes >= 60;

/** FPL's flags before the deadline of the coming gameweek: only injured, doubtful and suspended players. */
export function currentFlags(bs) {
  const out = {};
  for (const e of bs.elements) if (['i', 'd', 's'].includes(e.status) && (e.chance_of_playing_next_round ?? 0) < 100) out[e.id] = [e.status, e.news || ''];
  return out;
}

/** Regulars (60%+ of matches started) and the recent matches they missed that have no settled reason. */
export function openCases(players, histories, items, now = Date.now()) {
  const settled = new Map(items.map((x) => [`${x.id}|${x.kickoff}`, x]));
  const out = [];
  for (const e of players) {
    const h = (histories.get(e.id) ?? []).filter((r) => Date.parse(r.kickoff_time) + 2 * 3600_000 < now).sort((a, b) => Date.parse(b.kickoff_time) - Date.parse(a.kickoff_time));
    if (h.length < 4 || h.filter(startedMatch).length / h.length < 0.6) continue;
    h.slice(0, LOOK_BACK).forEach((r, i) => {
      if (startedMatch(r)) return;
      const x = settled.get(`${e.id}|${r.kickoff_time}`);
      if (x && (x.tries === undefined || x.tries >= MAX_TRIES)) return;
      out.push({ id: e.id, player: e.web_name, fullName: `${e.first_name} ${e.second_name}`, team: e.team, round: r.round, kickoff: r.kickoff_time, minutes: r.minutes, latest: i === 0, fitNow: e.status === 'a' && (e.chance_of_playing_next_round ?? 100) === 100, tries: x?.tries ?? 0 });
    });
  }
  return out;
}

/** An absence explained by the flag FPL showed before that gameweek's deadline. */
export function fromFlags(c, log) {
  const f = log[c.round]?.[c.id];
  if (!f) return null;
  const reason = f[0] === 's' ? 'suspension' : /ill|virus|sick/i.test(f[1]) ? 'illness' : 'injury';
  return { id: c.id, kickoff: c.kickoff, round: c.round, player: c.player, reason, oneOff: true, note: f[1] || (f[0] === 's' ? 'Suspended (FPL)' : 'Injury doubt (FPL)'), source: 'https://fantasy.premierleague.com/' };
}

/** Checks looked-up reasons. Anything unclear must be "unknown", which leaves the match counting as it did. */
export function fromAnswers(answers, open) {
  return answers.map((a) => {
    const c = open.find((x) => x.id === a.id && x.round === a.round);
    if (!c) throw new Error(`No open case for player ${a.id} in GW${a.round}`);
    const base = { id: c.id, kickoff: c.kickoff, round: c.round, player: c.player };
    if (a.reason === 'unknown') return { ...base, reason: 'unknown', oneOff: false, note: '', source: '', tries: c.tries + 1 };
    if (![...ONE_OFF, ...COUNTS].includes(a.reason)) throw new Error(`Unknown reason "${a.reason}"`);
    if (!/^https:\/\//.test(a.source ?? '') || !a.note?.trim()) throw new Error(`${c.player}: a reason needs a note and an https source`);
    // Still not right (e.g. a manager calls him a doubt): keep the lower start chance and look again next run.
    if (a.recovered === false && ONE_OFF.includes(a.reason)) return { ...base, reason: a.reason, oneOff: false, note: a.note.trim().slice(0, 160), source: a.source, tries: c.tries + 1 };
    return { ...base, reason: a.reason, oneOff: ONE_OFF.includes(a.reason), note: a.note.trim().slice(0, 160), source: a.source };
  });
}

export function merge(items, add, now = Date.now()) {
  const m = new Map(items.map((x) => [`${x.id}|${x.kickoff}`, x]));
  for (const x of add) m.set(`${x.id}|${x.kickoff}`, x);
  return [...m.values()].filter((x) => now - Date.parse(x.kickoff) < KEEP_DAYS * 86400_000).sort((a, b) => b.kickoff.localeCompare(a.kickoff) || a.id - b.id);
}

async function main() {
  const root = join(dirname(fileURLToPath(import.meta.url)), '..');
  const OUT = join(root, 'absences.json'); const LOG = join(root, 'tools', 'flag-log.json');
  const read = (f, d) => (existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : d);
  const api = async (p) => {
    for (let i = 0; ; i++) {
      try {
        const r = await fetch(`https://fantasy.premierleague.com/api/${p}`, { headers: { 'User-Agent': 'Mozilla/5.0' } });
        if (!r.ok) throw new Error(`FPL ${p}: ${r.status}`);
        return await r.json();
      } catch (e) { if (i >= 3) throw e; await new Promise((s) => setTimeout(s, 1500 * (i + 1))); }
    }
  };
  const bs = await api('bootstrap-static/');
  const teams = new Map(bs.teams.map((t) => [t.id, t.name]));
  let { items = [] } = read(OUT, {});
  const log = read(LOG, {});
  const next = bs.events.find((e) => Date.parse(e.deadline_time) > Date.now());
  if (next) log[next.id] = { ...(log[next.id] ?? {}), ...currentFlags(bs) };
  // Someone flagged earlier in the week but cleared before the deadline wasn't absent for that reason.
  if (next) for (const e of bs.elements) if (e.status === 'a' && (e.chance_of_playing_next_round ?? 100) === 100) delete log[next.id][e.id];
  for (const g of Object.keys(log)) if (next && +g < next.id - 8) delete log[g];

  const most = Math.max(...bs.elements.map((e) => e.starts));
  const regs = bs.elements.filter((e) => e.starts >= 3 && e.starts >= most * 0.4);
  const histories = new Map(); const queue = [...regs];
  await Promise.all(Array.from({ length: 5 }, async () => { for (let e; (e = queue.pop());) histories.set(e.id, (await api(`element-summary/${e.id}/`)).history); }));

  let open = openCases(regs, histories, items);
  items = merge(items, open.map((c) => fromFlags(c, log)).filter(Boolean));
  open = openCases(regs, histories, items);
  if (process.argv[2] === 'save') items = merge(items, fromAnswers(JSON.parse(readFileSync(process.argv[3], 'utf8')), open));
  writeFileSync(OUT, `${JSON.stringify({ about: 'Why Premier League regulars missed recent matches. oneOff = not about his place in the team.', items }, null, 1)}\n`);
  writeFileSync(LOG, `${JSON.stringify(log)}\n`);
  // Only fit players' latest absence is worth a news search: it moves the next prediction most.
  const todo = openCases(regs, histories, items).filter((c) => c.latest && c.fitNow);
  console.log(`${items.length} reasons saved. To look up: ${todo.length}`);
  for (const c of todo) console.log(JSON.stringify({ id: c.id, round: c.round, player: c.fullName, club: teams.get(c.team), kickoff: c.kickoff, minutes: c.minutes, tries: c.tries }));
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
