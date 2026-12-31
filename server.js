import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { exec } from 'node:child_process';
import { Chess } from 'chess.js';
import { evaluate, getReview, lacksClock, linesOf } from './lib/review.js';
import { Fail, findGame, read, siteOf } from './lib/import.js';
import { meet, suggest } from './lib/players.js';
import { chat, runTool, TOOL } from './lib/chat.js';
import { play } from './lib/visual.js';

const PORT = Number(process.env.PORT ?? 5174);
const HOME = `http://localhost:${PORT}`;
const OPEN = process.argv.includes('--open');
const open = () => OPEN && exec(`${{ win32: 'start ""', darwin: 'open' }[process.platform] ?? 'xdg-open'} ${HOME}`);
const ROOT = import.meta.dirname;
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.mp3': 'audio/mpeg' };
const VENDOR = {
  '/vendor/chess.js': 'node_modules/chess.js/dist/esm/chess.js',
  '/vendor/chessground.js': 'node_modules/chessground/dist/chessground.min.js',
  '/vendor/chessground.css': 'node_modules/chessground/assets/chessground.base.css',
  '/vendor/pieces.css': 'node_modules/chessground/assets/chessground.cburnett.css',
};

const chessCom = (url) => read(url, 'Chess.com', 'player');

const pgns = new Map();

// Everyone in the saved reviews can be suggested in the player search.
for (const f of fs.existsSync(path.join(ROOT, 'data')) ? fs.readdirSync(path.join(ROOT, 'data')) : []) {
  try {
    const { pgn } = JSON.parse(fs.readFileSync(path.join(ROOT, 'data', f), 'utf8'));
    const site = siteOf(pgn);
    if (site) for (const [, name] of pgn.matchAll(/^\[(?:White|Black) "([^"]+)"\]/gm)) meet(site, name);
  } catch {}
}

const LICHESS = 'lichess:';

/** Recent standard games, newest first. Lichess names arrive as "lichess:name". */
const games = (user) => (user.startsWith(LICHESS) ? lichessGames(user.slice(LICHESS.length)) : chessComGames(user));

async function lichessGames(user) {
  const url = `https://lichess.org/api/games/user/${encodeURIComponent(user.trim())}?max=70&pgnInJson=true&lastFen=true&opening=true&clocks=true&evals=false&perfType=ultraBullet,bullet,blitz,rapid,classical,correspondence`;
  const r = await fetch(url, { headers: { 'User-Agent': 'chess-review', Accept: 'application/x-ndjson' } }).catch(() => { throw new Fail(502, 'Could not reach Lichess.'); });
  if (r.status === 404) throw new Fail(404, 'No such player on Lichess.');
  if (r.status === 429) throw new Fail(502, 'Lichess is limiting requests. Try again in a minute.');
  if (!r.ok) throw new Fail(502, `Lichess answered with ${r.status}.`);
  const list = (await r.text()).split('\n').filter(Boolean).map((l) => JSON.parse(l));
  return list.filter((g) => g.variant === 'standard' && g.moves).slice(0, 60).map((g) => {
    pgns.set(g.id, g.pgn);
    const side = (s) => {
      const p = g.players[s];
      meet('lichess', p.user?.name);
      return {
        name: p.user?.name ?? (p.aiLevel ? `Stockfish level ${p.aiLevel}` : 'Anonymous'),
        rating: p.rating, result: g.winner ? (g.winner === s ? 'win' : 'loss') : 'draw',
      };
    };
    return { id: g.id, white: side('white'), black: side('black'), end: g.lastMoveAt / 1000, speed: g.speed, fen: g.lastFen };
  });
}

async function chessComGames(user) {
  const { archives } = await chessCom(`https://api.chess.com/pub/player/${encodeURIComponent(user.trim().toLowerCase())}/games/archives`);
  const out = [];
  for (const url of archives.reverse().slice(0, 12)) {
    const month = (await chessCom(url)).games.reverse();
    out.push(...month.filter((g) => g.rules === 'chess' && g.pgn && /\n1\. /.test(g.pgn) && !/\[SetUp "1"\]/.test(g.pgn)));
    if (out.length >= 60) break;
  }
  return out.slice(0, 60).map((g) => {
    pgns.set(g.uuid, g.pgn);
    const side = (s) => { meet('chess.com', g[s].username); return { name: g[s].username, rating: g[s].rating, result: g[s].result }; };
    return {
      id: g.uuid, white: side('white'), black: side('black'), end: g.end_time, speed: g.time_class, fen: g.fen,
    };
  });
}

async function openReview(id, user) {
  if (!/^[\w-]{8,64}$/.test(id ?? '')) throw new Fail(400, 'Unknown game.');
  // Lichess games saved before clock times were requested get them now.
  if (user?.startsWith(LICHESS) && !pgns.has(id) && lacksClock(id)) await games(user).catch(() => {});
  let r = getReview(id, pgns.get(id));
  if (!r && user) { await games(user); r = pgns.has(id) ? getReview(id, pgns.get(id)) : null; }
  if (!r) throw new Fail(404, 'Game not found.');
  return r;
}

/** Finds the game in a pasted link or PGN and returns its id. */
async function importGame(text) {
  const { id, pgn } = await findGame(text, (known, sans) => getReview(known, pgns.get(known))?.game.moves.map((m) => m.san).join() === sans.join());
  if (!pgns.has(id)) pgns.set(id, pgn);
  return id;
}

/** Both players as the page shows them. user is what finds their other games in the player search. */
function playersOf({ game: { headers: h }, pgn }) {
  const site = siteOf(pgn);
  const side = (color) => {
    const name = h[color], rating = h[`${color}Elo`];
    const real = site && /^[\w-]{2,30}$/.test(name) && name !== 'Anonymous';
    if (real) meet(site, name);
    return { name: name && name !== '?' ? name : color, rating: rating === '?' ? undefined : rating, user: real ? (site === 'lichess' ? LICHESS : '') + name : undefined };
  };
  return { type: 'players', site, white: side('White'), black: side('Black'), result: h.Result };
}

async function body(req) {
  let s = '';
  for await (const d of req) { s += d; if (s.length > 1e5) throw new Fail(413, 'Too long.'); }
  try { return JSON.parse(s); } catch { throw new Fail(400, 'Bad request.'); }
}

const json = (res, status, data) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(data)); };
const stream = (res) => { res.writeHead(200, { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' }); return (e) => res.write(JSON.stringify(e) + '\n'); };

/** Minimal MCP endpoint that lets Claude check moves with Stockfish while it answers a question. */
async function mcp(req, res, review) {
  if (req.method !== 'POST') return res.writeHead(405).end();
  const m = await body(req);
  if (m.id === undefined) return res.writeHead(202).end();
  const reply = (result) => json(res, 200, { jsonrpc: '2.0', id: m.id, result });
  if (m.method === 'initialize') return reply({ protocolVersion: m.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'board', version: '1' } });
  if (m.method === 'ping') return reply({});
  if (m.method === 'tools/list') return reply({ tools: [TOOL] });
  if (m.method === 'tools/call') {
    const text = await runTool(review, m.params.arguments ?? {}).catch((e) => e.message);
    return reply({ content: [{ type: 'text', text }] });
  }
  json(res, 200, { jsonrpc: '2.0', id: m.id, error: { code: -32601, message: 'Unknown method' } });
}

async function route(req, res) {
  // Only this machine's own pages may call the app, so other websites can't spend the Claude plan.
  const host = req.headers.host ?? '';
  if (!/^(localhost|127\.0\.0\.1):\d+$/.test(host)) throw new Fail(403, 'Forbidden');
  if (req.headers.origin && req.headers.origin !== `http://${host}`) throw new Fail(403, 'Forbidden');
  if (req.headers['sec-fetch-site'] === 'cross-site' && req.url.startsWith('/api')) throw new Fail(403, 'Forbidden');

  const url = new URL(req.url, `http://${host}`);
  const q = url.searchParams;
  if (url.pathname === '/api/games') return json(res, 200, await games(q.get('user') ?? ''));

  if (url.pathname === '/api/players') return json(res, 200, await suggest(q.get('site'), q.get('q') ?? ''));

  if (url.pathname === '/api/import' && req.method === 'POST') {
    const { text } = await body(req);
    if (typeof text !== 'string' || !text.trim()) throw new Fail(400, 'Bad request.');
    return json(res, 200, { id: await importGame(text) });
  }

  if (url.pathname === '/api/review') {
    const review = await openReview(q.get('id'), q.get('user'));
    const send = stream(res);
    send(playersOf(review));
    const off = review.subscribe((e) => { send(e); if (e.type === 'done' || e.type === 'error') res.end(); });
    return res.on('close', off);
  }

  if (url.pathname === '/api/eval') {
    let fen;
    try { fen = new Chess(q.get('fen')).fen(); } catch { throw new Fail(400, 'Bad position.'); }
    return json(res, 200, linesOf(await evaluate(fen)));
  }

  if (url.pathname === '/api/side' && req.method === 'POST') {
    const b = await body(req);
    const review = await openReview(b.id);
    if (!review.game.fens[b.at] || !Array.isArray(b.moves) || !b.moves.length || play(review.game.fens[b.at], b.moves).length < b.moves.length) throw new Fail(400, 'Bad request.');
    if (b.drop) { review.dropSide(b.at, b.moves); return json(res, 200, {}); }
    const send = stream(res);
    await review.side(b.at, b.moves, ({ moves, note }) => send({ type: 'side', moves, note })).catch((e) => send({ type: 'error', message: e.message }));
    return res.end();
  }

  if (url.pathname === '/api/chat' && req.method === 'POST') {
    const b = await body(req);
    const review = await openReview(b.id);
    if (typeof b.question !== 'string' || !b.question.trim() || !review.game.fens[b.at]) throw new Fail(400, 'Bad request.');
    const send = stream(res);
    const stop = new AbortController();
    res.on('close', () => stop.abort());
    try {
      await chat(review, b, `http://127.0.0.1:${PORT}/mcp/${review.id}`, (s) => send({ type: 'say', ...s }), stop.signal);
    } catch (e) {
      if (!stop.signal.aborted) send({ type: 'error', message: e.message });
    }
    return res.end();
  }

  if (url.pathname.startsWith('/mcp/')) return mcp(req, res, await openReview(url.pathname.slice(5)));

  const file = VENDOR[url.pathname] ? path.join(ROOT, VENDOR[url.pathname])
    : path.join(ROOT, 'public', path.normalize(url.pathname === '/' ? 'index.html' : url.pathname));
  if (!VENDOR[url.pathname] && !file.startsWith(path.join(ROOT, 'public') + path.sep)) throw new Fail(404, 'Not found');
  const data = await fs.promises.readFile(file).catch(() => { throw new Fail(404, 'Not found'); });
  res.writeHead(200, { 'Content-Type': `${TYPES[path.extname(file)] ?? 'application/octet-stream'}; charset=utf-8`, 'Cache-Control': 'no-cache' });
  res.end(data);
}

http.createServer((req, res) => {
  route(req, res).catch((e) => {
    if (!e.status) console.error(e);
    if (res.headersSent) return res.end();
    json(res, e.status ?? 500, { error: e.status ? e.message : 'Something went wrong.' });
  });
}).listen(PORT, '127.0.0.1', () => { console.log(HOME); open(); })
  .on('error', (e) => {
    // Already running: just show it.
    if (e.code === 'EADDRINUSE' && OPEN) return open();
    console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is in use. Set PORT to another number.` : e);
    process.exit(1);
  });
