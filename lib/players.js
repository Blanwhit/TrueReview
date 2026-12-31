// Suggestions for the player search. Lichess can look names up. Chess.com can't, so its lists of titled players
// and streamers are searched here, together with the players in the games seen so far and the exact name typed.
import fs from 'node:fs';
import path from 'node:path';

const HEADERS = { 'User-Agent': 'chess-review' };
const FILE = path.join(import.meta.dirname, '..', 'cache', 'players.json');
const WEEK = 7 * 24 * 3600 * 1000;
const TITLES = ['GM', 'WGM', 'IM', 'WIM', 'FM', 'WFM', 'NM', 'WNM', 'CM', 'WCM'];
const SHOWN = 8;

const met = { 'chess.com': new Map(), lichess: new Map() }; // lower-case name -> name
export const meet = (site, name) => { if (name && name !== '?') met[site].set(name.toLowerCase(), name); };

const get = async (url, wait = 10000) => {
  const r = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(wait) });
  if (!r.ok) throw Object.assign(new Error(`Answered with ${r.status}`), { status: r.status });
  return r.json();
};

let listed = []; // Chess.com's lists, strongest titles first: [name, title]
let loading;
/** Fills `listed` from the file kept from last time, or from Chess.com, one list after another. */
function load() {
  return loading ??= (async () => {
    try {
      const saved = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      listed = saved.players;
      if (Date.now() - saved.time < WEEK) return;
    } catch {}
    const players = [];
    for (const t of TITLES) {
      players.push(...(await get(`https://api.chess.com/pub/titled/${t}`)).players.map((name) => [name, t]));
      if (listed.length < players.length) listed = [...players];
    }
    const known = new Set(players.map(([name]) => name));
    for (const s of (await get('https://api.chess.com/pub/streamers')).streamers) {
      const name = s.username.toLowerCase();
      if (!known.has(name)) players.push([name, '']);
    }
    listed = players;
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, JSON.stringify({ time: Date.now(), players }));
  })().catch(() => { loading = undefined; }); // tried again at the next search
}

const exact = new Map(); // lower-case name -> { name, title } or null when there is no such player
async function lookUp(name) {
  if (!exact.has(name)) {
    try {
      const p = await get(`https://api.chess.com/pub/player/${encodeURIComponent(name)}`, 2500);
      exact.set(name, { name: p.url?.split('/').pop() || p.username, title: p.title ?? '' });
    } catch (e) {
      if (e.status !== 404) return null;
      exact.set(name, null);
    }
  }
  return exact.get(name);
}

async function chessCom(q) {
  const all = load();
  // The first list is enough to begin with. The rest arrive while the user types.
  for (let i = 0; i < 30 && !listed.length; i++) await Promise.race([all, new Promise((ok) => setTimeout(ok, 100))]);
  const found = new Map();
  const add = (name, title = '') => { const k = name.toLowerCase(); if (!found.has(k)) found.set(k, { name, title }); };
  const self = await lookUp(q);
  if (self) add(self.name, self.title);
  for (const [k, name] of met['chess.com']) if (k.startsWith(q)) add(name, listed.find(([n]) => n === k)?.[1]);
  for (const [name, title] of listed) {
    if (found.size >= SHOWN) break;
    if (name.startsWith(q)) add(name, title);
  }
  return [...found.values()];
}

async function lichess(q) {
  const found = new Map();
  for (const [k, name] of met.lichess) if (k.startsWith(q)) found.set(k, { name, title: '' });
  if (q.length >= 3) { // Lichess answers from three letters on
    const { result } = await get(`https://lichess.org/api/player/autocomplete?term=${encodeURIComponent(q)}&object=true`, 4000).catch(() => ({ result: [] }));
    for (const p of result) found.set(p.id, { name: p.name, title: p.title ?? '' });
  }
  return [...found.values()];
}

/** Up to eight players whose names begin with q: [{ name, title }]. */
export async function suggest(site, q) {
  q = q.trim().toLowerCase();
  if (!/^[\w-]{2,30}$/.test(q)) return [];
  return (await (site === 'lichess' ? lichess(q) : chessCom(q))).slice(0, SHOWN);
}
