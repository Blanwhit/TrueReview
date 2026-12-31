// Finds a single game from a pasted Chess.com or Lichess link, or from a pasted PGN.
import { createHash } from 'node:crypto';
import { Chess, DEFAULT_POSITION } from 'chess.js';

export class Fail extends Error { constructor(status, message) { super(message); this.status = status; } }

/** Reads JSON from one of the two sites. what: the thing asked for, such as "player". */
export async function read(url, site, what) {
  const r = await fetch(url, { headers: { 'User-Agent': 'chess-review', Accept: 'application/json' } }).catch(() => { throw new Fail(502, `Could not reach ${site}.`); });
  if (r.status === 404) throw new Fail(404, `No such ${what} on ${site}.`);
  if (r.status === 429) throw new Fail(502, `${site} is limiting requests. Try again in a minute.`);
  if (!r.ok) throw new Fail(502, `${site} answered with ${r.status}.`);
  return r.json();
}

/** The site a game was played on, from the text of its PGN: "chess.com", "lichess" or undefined. */
export function siteOf(pgn) {
  const where = pgn.match(/^\[Site "([^"]*)"\]/m)?.[1] ?? '';
  return /lichess\.org/i.test(where) ? 'lichess' : /chess\.com/i.test(where) ? 'chess.com' : undefined;
}

const VARIANT = 'Only standard chess games can be reviewed.';
const RUNNING = 'This game is not finished yet.';

async function fromLichess(id) {
  const g = await read(`https://lichess.org/game/export/${id}?pgnInJson=true&clocks=true&evals=false&opening=true`, 'Lichess', 'game');
  if (g.variant !== 'standard') throw new Fail(400, VARIANT);
  if (['created', 'started'].includes(g.status)) throw new Fail(409, RUNNING);
  return { id: g.id, pgn: g.pgn };
}

const SQUARES = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!?{~}(^)[_]@#$,./&-*++=';
/** Chess.com's packed moves, two characters each: from and to, where characters after the 64 squares are promotions. */
function unpack(list) {
  const name = (n) => 'abcdefgh'[n % 8] + (Math.floor(n / 8) + 1);
  return list.match(/../g)?.map(([a, b]) => {
    const from = SQUARES.indexOf(a);
    let to = SQUARES.indexOf(b), promotion;
    if (to > 63) {
      promotion = 'qnrb'[Math.floor((to - 64) / 3)];
      to = from + (from < 16 ? -8 : 8) + ((to - 1) % 3) - 1;
    }
    return { from: name(from), to: name(to), promotion };
  }) ?? [];
}

function write(g) {
  const c = new Chess();
  for (const [k, v] of Object.entries(g.pgnHeaders)) if (!['SetUp', 'FEN'].includes(k)) c.setHeader(k, String(v));
  const left = g.moveTimestamps?.split(',').map(Number); // tenths of a second
  unpack(g.moveList).forEach((m, i) => {
    c.move(m);
    const t = left?.[i];
    if (t !== undefined) c.setComment(`[%clk ${Math.floor(t / 36000)}:${String(Math.floor(t / 600) % 60).padStart(2, '0')}:${String(Math.floor(t / 10) % 60).padStart(2, '0')}.${t % 10}]`);
  });
  return c.pgn();
}

async function fromChessCom(kind, id) {
  const { game: g } = await read(`https://www.chess.com/callback/${kind}/game/${id}`, 'Chess.com', 'game');
  if (!g.isFinished) throw new Fail(409, RUNNING);
  if (g.type !== 'chess' || (g.pgnHeaders.FEN ?? DEFAULT_POSITION) !== DEFAULT_POSITION) throw new Fail(400, VARIANT);
  // The month's list has the same record as the player search. It can lag behind for a game that has just ended.
  const month = new Date(g.endTime * 1000).toISOString().slice(0, 7).replace('-', '/');
  const { games } = await read(`https://api.chess.com/pub/player/${encodeURIComponent(g.pgnHeaders.White.toLowerCase())}/games/${month}`, 'Chess.com', 'player').catch(() => ({ games: [] }));
  const listed = games.find((x) => (g.uuid ? x.uuid === g.uuid : x.url.endsWith(`/${g.id}`)));
  return { id: listed?.uuid ?? g.uuid ?? `daily-${g.id}`, pgn: listed?.pgn ?? write(g) };
}

function fromLink(text) {
  const [, lichess] = text.match(/lichess\.org\/(?:embed\/)?(?:game\/)?(?:export\/)?(\w{8})(?:\w{4})?(?![\w-])/i) ?? [];
  if (lichess) return fromLichess(lichess);
  const [, where, id] = text.match(/chess\.com\/([^\s?#]*?\b(?:game|live|daily)\/)([\da-f]{8}-[\da-f-]{27}|\d+)(?![\w-])/i) ?? [];
  if (id) return fromChessCom(/daily/i.test(where) ? 'daily' : 'live', id);
  throw new Fail(400, /https?:|www\.|\.(com|org)\b/i.test(text) ? 'This is not a link to a Chess.com or Lichess game.' : 'No game found in this text.');
}

const TAG = /^\s*\[[A-Z]\w*\s+"/;

/** The first game of a PGN. has(id, sans) tells whether a game with this id and these moves is already known. */
function fromPgn(text, has) {
  const lines = text.replace(/\u00a0/g, ' ').replaceAll('…', '...').replace(/^(\s*\[(?:White|Black) )""/gm, '$1"?"').split(/\r?\n/);
  const moves = lines.findIndex((l) => l.trim() && !TAG.test(l));
  const next = lines.findIndex((l, i) => moves >= 0 && i > moves && TAG.test(l));
  const pgn = lines.slice(0, next < 0 ? undefined : next).join('\n').trim();
  const c = new Chess();
  try { c.loadPgn(pgn); } catch (e) {
    const [, bad] = e.message.match(/^Invalid move in PGN: (.+)/) ?? [];
    throw new Fail(400, bad ? `This PGN has a move that is not possible: ${bad}` : 'This PGN could not be read.');
  }
  const h = c.getHeaders();
  const sans = c.history();
  if (!sans.length) throw new Fail(400, 'This PGN has no moves.');
  if (c.history({ verbose: true })[0].before !== DEFAULT_POSITION) throw new Fail(400, VARIANT);
  // The same game found through the player search keeps its review.
  const own = siteOf(pgn) && `${h.Link ?? ''} ${h.Site}`.match(/[\da-f]{8}-[\da-f-]{27}|(?<=org\/(?:game\/)?)\w{8}\b/i)?.[0];
  if (own && has(own, sans)) return { id: own, pgn };
  const hash = createHash('sha256').update(JSON.stringify([h.White, h.Black, h.Date, sans])).digest('hex').slice(0, 20);
  return { id: `pgn-${hash}`, pgn };
}

/** { id, pgn } of the game in a pasted link or PGN. */
export async function findGame(text, has) {
  text = text.trim();
  const isPgn = /^\s*\[[A-Z]\w*\s+"/m.test(text) || /(^|\s)1\s*\.\s*[a-hKQRBNO0]/.test(text) || /^[a-hN]\S{1,2}\s+[a-hN]\S{1,2}(\s|$)/.test(text);
  return isPgn ? fromPgn(text, has) : fromLink(text);
}
