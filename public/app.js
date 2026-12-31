import { Chessground } from '/vendor/chessground.js';
import { Chess } from '/vendor/chess.js';
import { moveSound, play, soundOn, toggleSound } from '/sound.js';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids); return n; };

/** Three moving dots, where something is still loading. */
const dots = (size = '') => el('span', { className: `dots ${size}`, role: 'img', ariaLabel: 'Loading' }, el('i'), el('i'), el('i'));

const BOOK = '<svg viewBox="0 0 24 24" fill="#fff"><path d="M11.4 8C10 7 8 6.700 5.500 6.700v9.600c2.500 0 4.500.3 5.900 1.300zM12.600 8c1.400-1 3.400-1.300 5.900-1.300v9.600c-2.500 0-4.500.3-5.900 1.300z"/></svg>';
const THUMB = '<svg viewBox="0 0 24 24" fill="#fff"><path transform="translate(5 4.500) scale(.58)" d="M1 21h4V9H1v12zm22-11c0-1.100-.9-2-2-2h-6.310l.95-4.570.03-.32c0-.41-.17-.79-.44-1.060L14.170 1 7.590 7.590C7.220 7.950 7 8.450 7 9v10c0 1.100.9 2 2 2h9c.83 0 1.540-.5 1.840-1.220l3.020-7.050c.09-.23.14-.47.14-.73v-2z"/></svg>';
const LABELS = {
  brilliant: ['!!', '#14b3a6', 'Brilliant'], great: ['!', '#4f88cf', 'Great'], best: ['★', '#4c9f3c', 'Best'],
  excellent: [THUMB, '#8fb535', 'Excellent'], good: ['✓', '#8f9f86', 'Good'], book: [BOOK, '#a07c52', 'Book'],
  forced: ['→', '#7b8388', 'Forced'], inaccuracy: ['?!', '#dbab1c', 'Inaccuracy'], mistake: ['?', '#e57d28', 'Mistake'],
  miss: ['×', '#dd6488', 'Miss'], blunder: ['??', '#cb3a32', 'Blunder'],
};
const tint = (label) => `color-mix(in srgb, ${LABELS[label][1]} 75%, white)`;
const LOUD = new Set(['brilliant', 'great', 'inaccuracy', 'mistake', 'miss', 'blunder']);
const icon = (label) => {
  const [g, c, name] = LABELS[label];
  const n = el('span', { className: 'icon', title: name, innerHTML: g });
  n.style.setProperty('--c', c);
  return n;
};
const badge = (label) => {
  const [g, c] = LABELS[label];
  const mark = g.startsWith('<svg') ? `<g transform="translate(66 -14) scale(2)">${g.replace('<svg viewBox="0 0 24 24" fill="#fff">', '<g fill="#fff">').replace('</svg>', '</g>')}</g>`
    : `<text x="90" y="${g.length > 1 ? 21 : 22}" font-size="${g.length > 1 ? 30 : 34}" font-weight="800" font-family="Segoe UI,sans-serif" fill="#fff" text-anchor="middle">${g}</text>`;
  return `<circle cx="90" cy="10" r="24" fill="${c}"/>${mark}`;
};

const num = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'}`;
const pct = (s) => (s.mate === 0 ? (s.winner === 'w' ? 100 : 0) : s.mate !== undefined ? (s.mate > 0 ? 100 : 0) : 100 / (1 + Math.exp(-0.00368208 * s.cp)));
const show = (s) => (s.mate === 0 ? '#' : s.mate !== undefined ? `${s.mate < 0 ? '-' : ''}M${Math.abs(s.mate)}` : (Math.abs(s.cp) < 5 ? "0.0" : `${s.cp > 0 ? "+" : ""}${(s.cp / 100).toFixed(1)}`));

/** Whether the open game's review is still being made. */
const reviewing = () => !g.error && !g.done;

/** Calls onItem for each JSON line of a streamed response. */
async function readStream(res, onItem) {
  if (!res.ok) throw new Error((await res.json()).error);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buf = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    buf += value;
    const parts = buf.split('\n');
    buf = parts.pop();
    for (const p of parts) if (p) onItem(JSON.parse(p));
  }
}

/* ---------- Home ---------- */

// A player is kept as "name" for Chess.com and "lichess:name" for Lichess.
let site = 'chess.com', user = '';
const player = () => (site === 'lichess' ? `lichess:${user}` : user);
function setPlayer(p) {
  site = p.startsWith('lichess:') ? 'lichess' : 'chess.com';
  user = site === 'lichess' ? p.slice(8) : p;
  $('site').value = site;
  $('user').value = user;
}
setPlayer(localStorage.user ?? '');

function gameCard(g) {
  const mine = g.black.name.toLowerCase() === user.toLowerCase() ? 'black' : 'white';
  const foe = g[mine === 'white' ? 'black' : 'white'];
  const r = g[mine].result;
  const out = r === 'win' ? 'win' : foe.result === 'win' ? 'loss' : 'draw';
  const mini = el('div', { className: 'mini' });
  const card = el('button', { className: 'game', onclick: () => { location.hash = `${player()}/${g.id}`; } }, mini,
    el('b', { textContent: foe.rating ? `${foe.name} (${foe.rating})` : foe.name }),
    el('small', {}, el('span', { className: out, textContent: { win: 'Won', loss: 'Lost', draw: 'Draw' }[out] }),
      el('span', { textContent: g.speed }), el('span', { textContent: new Date(g.end * 1000).toLocaleDateString(undefined, { month: 'short', day: 'numeric' }) })));
  requestAnimationFrame(() => Chessground(mini, { fen: g.fen, orientation: mine, viewOnly: true, coordinates: false }));
  return card;
}

let homeWait;
/** Dots in place of the games while a list or a game loads, unless that is almost instant. */
function waitHome(on) {
  clearTimeout(homeWait);
  const set = () => { $('home-wait').hidden = !on; $('games').hidden = on; };
  if (on) homeWait = setTimeout(set, 300); else set();
}

let listed = '';
async function loadGames() {
  const err = $('home-error');
  err.hidden = true;
  const button = $('find').querySelector('button');
  button.disabled = true;
  const who = player();
  waitHome(true);
  try {
    const res = await fetch(`/api/games?user=${encodeURIComponent(who)}`);
    const data = await res.json();
    if (who !== player()) return;
    if (!res.ok) throw new Error(data.error);
    if (!data.length) throw new Error('No games found.');
    $('games').replaceChildren(...data.map(gameCard));
    localStorage.user = listed = who;
  } catch (e) {
    if (who !== player()) return;
    $('games').replaceChildren();
    listed = '';
    err.textContent = e.message;
    err.hidden = false;
  } finally {
    button.disabled = false;
    if (who === player() && !g) waitHome(false);
  }
}

/* Player suggestions while typing. */
let picked = -1, typed = 0, waiting;
const options = () => [...$('suggestions').children];
function closeSuggestions() {
  clearTimeout(waiting);
  typed++; // answers still on their way are dropped
  picked = -1;
  $('suggestions').hidden = true;
  $('user').setAttribute('aria-expanded', false);
  $('user').removeAttribute('aria-activedescendant');
}
function pick(n) {
  const all = options();
  picked = (n + all.length) % all.length;
  all.forEach((o, i) => o.setAttribute('aria-selected', i === picked));
  $('user').setAttribute('aria-activedescendant', all[picked].id);
  all[picked].scrollIntoView({ block: 'nearest' });
}
function choose(name) {
  $('user').value = name;
  closeSuggestions();
  $('find').requestSubmit();
}
$('user').oninput = $('site').onchange = () => {
  clearTimeout(waiting);
  const mine = ++typed;
  const q = $('user').value.trim();
  if (q.length < 2) return closeSuggestions();
  waiting = setTimeout(async () => {
    const found = await fetch(`/api/players?site=${$('site').value}&q=${encodeURIComponent(q)}`).then((r) => (r.ok ? r.json() : [])).catch(() => []);
    if (mine !== typed) return;
    if (!found.length) return closeSuggestions();
    picked = -1;
    $('user').removeAttribute('aria-activedescendant');
    $('suggestions').replaceChildren(...found.map((p, i) => {
      const o = el('li', { id: `suggestion-${i}`, role: 'option', onclick: () => choose(p.name) }, ...(p.title ? [el('b', { textContent: p.title })] : []), p.name);
      o.setAttribute('aria-selected', false);
      o.onpointerdown = (e) => e.preventDefault(); // keeps the cursor in the field
      return o;
    }));
    $('suggestions').hidden = false;
    $('user').setAttribute('aria-expanded', true);
  }, 150);
};
$('user').onblur = closeSuggestions;
$('user').onkeydown = (e) => {
  if ($('suggestions').hidden) return;
  if (e.key === 'ArrowDown') pick(picked + 1);
  else if (e.key === 'ArrowUp') pick(picked < 0 ? -1 : picked - 1);
  else if (e.key === 'Escape') closeSuggestions();
  else if (e.key === 'Enter' && picked >= 0) options()[picked].click();
  else return;
  e.preventDefault();
};

$('find').onsubmit = (e) => {
  e.preventDefault();
  closeSuggestions();
  site = $('site').value;
  user = $('user').value.trim();
  if (decodeURIComponent(location.hash.slice(1)) === player()) loadGames();
  else location.hash = player();
};

/* Importing one game from a link or PGN. */

/** The id of the game in a link or PGN. A game that has only just ended may take the site a moment: `patient` waits for it. */
async function findGame(text, signal, patient = 0) {
  const res = await fetch('/api/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }), signal });
  const data = await res.json();
  if (res.ok) return data.id;
  if (!patient || ![404, 409].includes(res.status)) throw new Error(data.error);
  await new Promise((ok) => setTimeout(ok, 2000));
  return findGame(text, signal, patient - 1);
}

/** Opens the game of an address like #import=<link>&user=<name>, which the browser extension uses. */
async function openLink(hash) {
  const q = new URLSearchParams(hash);
  if (q.get('user')) setPlayer(q.get('user'));
  $('home-error').hidden = true;
  waitHome(true);
  try {
    const id = await findGame(q.get('import'), undefined, 4);
    if (location.hash.slice(1) === hash) location.replace(`#${player()}/${id}`); // "back" doesn't import again
  } catch (e) {
    if (location.hash.slice(1) !== hash) return;
    waitHome(false);
    $('home-error').textContent = e instanceof TypeError ? 'Connection lost.' : e.message;
    $('home-error').hidden = false;
  }
}

let importing = null;
function stopImport() {
  importing?.abort();
  importing = null;
  $('open').disabled = false;
  $('open').replaceChildren('Open');
}
/** Closes the menu at once. The dialog's own close event can come late. */
function closeImport() { stopImport(); $('importer').close(); }
$('import').onclick = () => { $('source').value = ''; $('paste-error').hidden = true; $('importer').showModal(); };
$('cancel').onclick = closeImport;
$('importer').oncancel = stopImport; // Escape
$('importer').onpointerdown = (e) => {
  const r = $('importer').getBoundingClientRect();
  if (e.target === $('importer') && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) closeImport();
};
$('source').onpaste = () => setTimeout(() => $('paste').requestSubmit());
$('source').onkeydown = (e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); $('paste').requestSubmit(); } };
$('paste').onsubmit = async (e) => {
  e.preventDefault();
  stopImport();
  const mine = importing = new AbortController();
  const err = $('paste-error');
  err.hidden = true;
  $('open').disabled = true;
  $('open').replaceChildren(dots());
  try {
    const id = await findGame($('source').value, mine.signal);
    if (importing !== mine) return;
    closeImport();
    location.hash = `${player()}/${id}`;
  } catch (e) {
    if (importing !== mine) return;
    stopImport();
    err.textContent = e instanceof TypeError ? 'Connection lost.' : e.message;
    err.hidden = false;
  }
};

/* ---------- Review ---------- */

let g = null;      // the open game: { id, fens, moves, evals, comments, chat, sides }
let at = 0;        // game position on the board, or the one a side line leaves from
let path = [];     // the side line's moves up to the board: { san, from, to, color, fen, at, up, kids, note }
let line = [];     // moves shown beyond that position
let step = 0;      // how many of them are on the board
let say = null;    // the sentence whose arrows are drawn
let side = 'white';
let closeStream = null;
let timer = null;
const evalCache = new Map(); // fen -> best lines

const board = Chessground($('board'), {
  animation: { duration: 220 },
  draggable: { showGhost: true },
  movable: { free: false, showDests: true, events: { after: dragged } },
  premovable: { enabled: false },
  drawable: {
    brushes: {
      white: { key: 'white', color: '#eda02c', opacity: 0.92, lineWidth: 11 },
      black: { key: 'black', color: '#3a78c9', opacity: 0.92, lineWidth: 11 },
      idea: { key: 'idea', color: '#cf4760', opacity: 0.8, lineWidth: 7 },
      green: { key: 'g', color: '#6f9e3c', opacity: 1, lineWidth: 10 }, red: { key: 'r', color: '#cb3a32', opacity: 1, lineWidth: 10 },
      blue: { key: 'b', color: '#3a78c9', opacity: 1, lineWidth: 10 }, yellow: { key: 'y', color: '#eda02c', opacity: 1, lineWidth: 10 },
    },
  },
});

const fenNow = () => (step ? line[step - 1] : path.at(-1))?.fen ?? g.fens[at];
const played = () => [...path, ...line.slice(0, step)]; // the moves on the board that are not the game's
const brushOf = (m) => (m.color === 'w' ? 'white' : 'black');

/** The note about the move that led to the position on the board, before any line. */
const noteHere = () => (path.length ? path.at(-1).note : g.comments[at]);

function shapes() {
  const out = [];
  if (say) {
    if (step === 0) {
      line.slice(0, 3).forEach((m, i) => out.push({ orig: m.from, dest: m.to, brush: brushOf(m), label: line.length > 1 ? { text: String(i + 1) } : undefined }));
    } else if (step < line.length) out.push({ orig: line[step].from, dest: line[step].to, brush: brushOf(line[step]) });
    if (step === 0 || step === line.length) {
      const taken = new Set(out.map((s) => s.orig + s.dest));
      for (const a of say.arrows) if (!taken.has(a)) out.push({ orig: a.slice(0, 2), dest: a.slice(2), brush: 'idea' });
      for (const s of say.squares) out.push({ orig: s, brush: 'idea' });
    }
  }
  const c = noteHere();
  if (c && step === 0) out.push({ orig: (path.at(-1) ?? g.moves[at - 1]).to, customSvg: { html: badge(c.label) } });
  return out;
}

function draw() {
  const fen = fenNow();
  const c = new Chess(fen);
  const dests = new Map();
  for (const m of c.moves({ verbose: true })) dests.set(m.from, [...(dests.get(m.from) ?? []), m.to]);
  const last = played().at(-1) ?? g.moves[at - 1];
  const turn = c.turn() === 'w' ? 'white' : 'black';
  board.set({
    fen, orientation: side, turnColor: turn, check: c.inCheck(),
    lastMove: last ? [last.from, last.to] : undefined,
    movable: { color: turn, dests },
  });
  // The played move's squares take the color of its quality.
  const mark = !step && noteHere()?.label;
  $('board').style.setProperty('--mark', mark ? LABELS[mark][1] : '#edbe3c');
  board.setAutoShapes(shapes());
  if (heard !== fen) hear(last);
  heard = fen;
  drawTaken();
  drawBar(fen);
  drawLines(fen);
  drawNote();
  drawChat();
  drawMoves();
  drawGraph();
  drawClock();
}

/** Plays what happened on the board: a move and what came with it. */
function hear(last) {
  if (!last) return play('game-start');
  const away = played().length > 0;
  const timed = away ? null : g.clock?.moves[at - 1];
  const names = [moveSound(last.san, (last.color === 'w') === (side === 'white'), timed && g.clock.tenths && timed.spent <= 0.1)];
  if (away ? last.san.endsWith('#') : at === g.moves.length) names.push('game-end');
  // The move on which a clock first runs low.
  if (timed && timed.left < g.clock.low && (g.clock.moves[at - 3]?.left ?? g.clock.base) >= g.clock.low) names.push('tenseconds');
  play(...names);
}

const clockText = (s, tenths = s < 20 && g.clock.tenths) => {
  const t = Math.floor(s);
  const h = Math.floor(t / 3600), rest = `${h ? String(Math.floor(t / 60) % 60).padStart(2, '0') : Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
  return h ? `${h}:${rest}` : tenths ? `${rest}.${Math.floor((s * 10) % 10)}` : rest;
};
const spentText = (s) => (s < 10 && g.clock.tenths ? `${s.toFixed(1)}s` : s < 60 ? `${Math.round(s)}s` : clockText(Math.round(s), false));

/** Both clocks beside the board, and the time each move took. */
function drawClock() {
  const k = g.clock;
  $('clock').hidden = !k;
  if (!k) return;
  for (const [row, mine] of [['bottom', true], ['top', false]]) {
    const color = (side === 'white') === mine ? 1 : 0; // White moves on odd plies
    const last = at - ((at % 2) === color ? 0 : 1);
    const left = last > 0 ? k.moves[last - 1].left : k.base;
    const box = $(row).querySelector('time') ?? $(row).appendChild(el('time'));
    box.textContent = clockText(left);
    box.className = `${left < k.low ? 'low ' : ''}${at < g.moves.length && (at % 2 ? 0 : 1) === color ? 'turn' : ''}`;
  }
  if ($('times').dataset.key !== g.id) {
    $('times').dataset.key = g.id;
    const cell = (s) => el('b', { textContent: clockText(Math.round(s), false) });
    const ends = [k.moves.at(g.moves.length % 2 ? -1 : -2), k.moves.at(g.moves.length % 2 ? -2 : -1)];
    $('times').replaceChildren(...k.phases.flatMap((p) => [el('span', { textContent: p.name[0].toUpperCase() + p.name.slice(1) }), cell(p.w), cell(p.b)]),
      el('span', { textContent: 'Time left' }), ...ends.map((m) => el('b', { textContent: clockText(m?.left ?? k.base), className: m && m.left < k.low ? 'low' : '' })));
  }
  // White's bars go up and Black's down. The root keeps short moves visible next to long ones.
  const top = Math.sqrt(Math.max(1, ...k.moves.map((m) => m.spent)));
  $('spent').setAttribute('viewBox', `0 0 ${k.moves.length} 40`);
  $('spent').innerHTML = k.moves.map((m, i) => {
    const h = Math.max(0.8, (Math.sqrt(m.spent) / top) * 19);
    return `<rect x="${i}" y="0" width="1" height="40" fill="${i + 1 === shown ? '#eda02c33' : 'transparent'}"><title>${num(i + 1)} ${g.moves[i].san} ${spentText(m.spent)}</title></rect>`
      + `<rect pointer-events="none" x="${i + 0.08}" y="${i % 2 ? 20 : 20 - h}" width="0.84" height="${h}" fill="${m.left < k.low ? '#e0675a' : i % 2 ? '#86977f' : '#e6e5dc'}"/>`;
  }).join('');
}

/** The best lines known for the position on the board, or undefined. */
const linesNow = () => (played().length ? evalCache.get(fenNow()) : g.lines[at]);
const FIGURE = { w: { K: '♚', Q: '♛', R: '♜', B: '♝', N: '♞' }, b: { K: '♔', Q: '♕', R: '♖', B: '♗', N: '♘' } };
const open = new Set(); // which of the three lines are unfolded

/** Stockfish's three best lines for the position on the board. A click plays the line up to that move. */
function drawLines(fen) {
  const box = $('lines');
  const best = linesNow();
  const stuck = g.error && !played().length;
  const key = `${fen}${best ? best.map((l) => show(l.score)) : ''}${[...open]}${stuck}`;
  if (box.dataset.key === key) return;
  box.dataset.key = key;
  if (!best) { // keep the old lines in place for a moment, dimmed, in case the new ones arrive at once
    const wait = () => { box.classList.remove('old'); box.replaceChildren(...[0, 1, 2].map(() => el('div', { className: 'pv' }, el('div', { className: 'wait' })))); };
    if (stuck) box.replaceChildren();
    else if (!box.childElementCount) wait();
    else { box.classList.add('old'); setTimeout(() => { if (box.dataset.key === key) wait(); }, 400); }
    return;
  }
  box.classList.remove('old');
  const start = at + played().length;
  box.replaceChildren(...best.filter((l) => l.san.length).map((l, n) => {
    const c = new Chess(fen);
    const moves = l.san.map((san) => { const m = c.move(san); return { san: m.san, from: m.from, to: m.to, color: m.color, fen: m.after }; });
    const s = l.score;
    const score = s.mate !== undefined ? show(s) : `${s.cp > 0 ? '+' : ''}${(s.cp / 100).toFixed(2)}`;
    const row = el('div', { className: `pv${open.has(n) ? ' open' : ''}` }, el('b', { className: pct(s) >= 50 ? 'white' : 'black', textContent: score }));
    const list = el('span');
    moves.forEach((m, i) => {
      const ply = start + i + 1;
      const figure = FIGURE[m.color][m.san[0]];
      list.append(el('button', { onclick: () => explore(moves, i + 1) }, `${ply % 2 || i === 0 ? `${num(ply)} ` : ''}`, ...(figure ? [el('i', { textContent: figure }), m.san.slice(1)] : [m.san])), ' ');
    });
    row.append(list, el('button', { className: 'fold', textContent: '▾', ariaLabel: open.has(n) ? 'Shorten line' : 'Show whole line', onclick: () => { if (!open.delete(n)) open.add(n); drawLines(fenNow()); } }));
    return row;
  }));
}

/** Carries on from the position on the board with the first n of these moves. */
function explore(moves, n) {
  add(at, [...played(), ...moves.slice(0, n)]);
}

let heard = '';
let barFen = '';
function drawBar(fen) {
  barFen = fen;
  const put = (s) => {
    if (barFen !== fen) return;
    const w = pct(s);
    $('bar').classList.toggle('flip', side === 'black');
    $('bar-fill').style.height = `${Math.max(3, Math.min(97, w))}%`;
    const n = $('bar-num');
    n.textContent = show(s).replace('+', '').replace('-', '');
    const low = (w >= 50) === (side === 'white');
    n.style.cssText = `${low ? 'bottom' : 'top'}:3px;color:${w >= 50 ? '#222' : '#eee'}`;
    const score = document.querySelector('#note .score');
    if (score) score.textContent = show(s);
  };
  const known = linesNow();
  if (known) return queueMicrotask(() => put(known[0].score));
  if (!played().length) return;
  setTimeout(async () => {
    if (barFen !== fen) return;
    const r = await fetch(`/api/eval?fen=${encodeURIComponent(fen)}`).catch(() => null);
    if (r?.ok) { evalCache.set(fen, await r.json()); put(evalCache.get(fen)[0].score); if (barFen === fen) drawLines(fen); }
    else if (barFen === fen) { $('lines').dataset.key = ''; $('lines').replaceChildren(); document.querySelector('#note .score')?.replaceChildren(); }
  }, 150);
}

/** A clickable paragraph of sentences, with the moves of the active one underneath. */
function paragraph(says) {
  const p = el('p', { className: 'says' });
  const box = el('div', {}, p);
  for (const s of says) {
    const n = el('span', { className: `say${s === say ? ' on' : ''}`, textContent: s.t, tabIndex: 0, role: 'button' });
    n.onclick = () => focus(s);
    n.onkeydown = (e) => { if (e.key === 'Enter') focus(s); };
    p.append(n, ' ');
  }
  if (says.includes(say) && line.length) box.append(chips());
  return box;
}

function chips() {
  const row = el('div', { className: 'line' });
  row.append(el('button', { className: timer ? 'stop' : 'play', textContent: timer ? '❚❚' : '▶', ariaLabel: timer ? 'Pause' : 'Play line', onclick: () => (timer ? pause() : playLine()) }));
  line.forEach((m, i) => {
    const ply = at + path.length + i + 1;
    const b = el('button', { textContent: `${ply % 2 || i === 0 ? `${num(ply)} ` : ''}${m.san}`, className: step === i + 1 ? 'on' : '', onclick: () => { pause(); step = i + 1; draw(); } });
    b.style.setProperty('--c', m.color === 'w' ? 'var(--white-move)' : '#6ba0e6');
    row.append(b);
  });
  return row;
}

let shown = 0;     // the game move the note is about; stays put while a "before" sentence rewinds the board
let noted = null;  // the side line move the note is about instead
const noteNow = () => (noted ? noted.note : g.comments[shown]);
function drawNote() {
  const note = $('note');
  const c = noteNow();
  const mv = noted ?? g.moves[shown - 1];
  const error = noted ? noted.error : g.error;
  const score = noted ? c?.score : g.evals[shown];
  const head = el('header');
  if (c) head.append(icon(c.label));
  if (mv) head.append(el('span', { textContent: `${num(noted ? depth(noted) : shown)} ${mv.san}` }));
  if (c) { const l = el('span', { className: 'label', textContent: LABELS[c.label][2] }); l.style.color = tint(c.label); head.append(l); }
  const s = linesNow()?.[0].score;
  head.append(el('span', { className: 'score' }, ...(s ? [show(s)] : played().length || reviewing() ? [dots()] : [])));
  const kids = [head];
  const opening = c?.label === 'book' && (noted ? c.opening : g.openings?.[shown]);
  if (opening) kids.push(el('button', { className: 'opening', textContent: opening, title: 'Explain this opening', onclick: () => askChat(`Explain the ${opening} and show its basics on the board.`) }));
  else if (c?.label === 'book' && !noted && !g.openings && reviewing()) kids.push(dots());
  if (c) { kids.push(paragraph(c.says)); if (c.eval) kids.push(el('p', { className: 'why' }, el('b', { textContent: `Eval${score ? ` (${show(score)})` : ''} explanation:` }), ` ${c.eval}`)); }
  else if (error) kids.push(el('p', { className: 'error', textContent: error }), el('button', { textContent: 'Try again', style: 'padding:6px 14px', onclick: noted ? () => { grade(noted); drawNote(); } : connect }));
  else if (mv) kids.push(...[1, 2, 3].map(() => el('div', { className: 'wait' })));
  note.hidden = !mv && !error; // nothing to say about the starting position
  note.replaceChildren(...kids);
}

function drawChat() {
  const box = $('chat');
  const key = JSON.stringify([g.chat.map((c) => [c.question, c.says.length, c.error, c.busy]), g.chat.some((c) => c.says.includes(say)) && [g.chat.findIndex((c) => c.says.includes(say)), g.chat.flatMap((c) => c.says).indexOf(say), step, !!timer]]);
  if (box.dataset.key === key) return;
  const grew = box.dataset.n !== String(g.chat.reduce((n, c) => n + 1 + c.says.length, 0));
  box.dataset.key = key;
  box.dataset.n = g.chat.reduce((n, c) => n + 1 + c.says.length, 0);
  const keep = box.scrollTop;
  box.replaceChildren(...g.chat.flatMap((c) => {
    const a = el('div', { className: 'a' });
    if (c.says.length) a.append(paragraph(c.says));
    if (c.says.length && c.busy) a.querySelector('.says').append(dots());
    if (c.busy && !c.says.length) a.append(el('div', { className: 'wait' }), el('div', { className: 'wait' }));
    if (c.error) a.append(el('p', { className: 'error', textContent: c.error }));
    return [el('div', { className: 'q', textContent: c.question }), a];
  }));
  box.scrollTop = grew ? box.scrollHeight : keep;
}

/** Scrolls the list of moves to this one, if it is out of sight. */
function reveal(b) {
  const list = $('moves');
  if (getComputedStyle(list).overflowY !== 'auto') return;
  const y = b.getBoundingClientRect().top - list.getBoundingClientRect().top + list.scrollTop;
  if (y < list.scrollTop + 40 || y > list.scrollTop + list.clientHeight - 70) list.scrollTop = y - list.clientHeight / 2;
}

/** The moves the user tried, each line under the game move it replaces. */
function drawSides() {
  const list = $('moves');
  const key = (kids) => kids?.map((n) => `${n.san}${n.note?.label ?? n.busy}${n === noted ? '<' : ''}(${key(n.kids)})`).join();
  const now = g.sides.map((kids, i) => `${i}${key(kids)}`).join();
  if (list.dataset.sides === now) return;
  list.dataset.sides = now;
  list.querySelectorAll('.side').forEach((n) => n.remove());
  const pairs = list.querySelectorAll('.pair');
  g.sides.forEach((kids, from) => {
    let after = pairs[Math.min(from >> 1, pairs.length - 1)];
    while (after?.nextElementSibling?.classList.contains('side')) after = after.nextElementSibling;
    for (const n of kids) {
      const li = el('li', { className: 'side' }, ...sideMoves([n], true), el('button', { className: 'drop', textContent: '×', title: 'Remove', ariaLabel: `Remove the line with ${n.san}`, onclick: () => drop(n) }));
      if (after) after.after(li); else list.append(li);
      after = li;
    }
  });
  const on = list.querySelector('.side .on');
  if (on) reveal(on);
}

/** A side line's moves in a row, other tries in parentheses after the move they replace. */
function sideMoves(kids, first) {
  if (!kids.length) return [];
  const move = (n, first) => {
    const ply = depth(n);
    const c = n.note;
    const b = el('button', { className: n === noted ? 'on' : '', onclick: () => visit(n) }, ...(first || ply % 2 ? [el('span', { textContent: num(ply) })] : []), n.san, ...(c ? [icon(c.label)] : n.busy ? [dots('small')] : []));
    if (c) b.style.color = tint(c.label);
    return b;
  };
  const [main, ...others] = kids;
  return [move(main, first), ...others.flatMap((n) => ['(', move(n, true), ...sideMoves(n.kids), ')']), ...sideMoves(main.kids)];
}

function drawMoves() {
  const list = $('moves');
  if (list.querySelectorAll('.pair').length !== Math.ceil(g.moves.length / 2)) {
    list.replaceChildren();
    for (let i = 0; i < g.moves.length; i += 2) {
      const li = el('li', { className: `pair${i % 4 ? ' even' : ''}` }, el('span', { textContent: i / 2 + 1 }));
      for (const j of [i, i + 1]) if (g.moves[j]) li.append(el('button', { onclick: () => go(j + 1) }));
      li.append(el('small'));
      list.append(li);
    }
  }
  list.querySelectorAll('.pair > button').forEach((b, i) => {
    const c = g.comments[i + 1];
    const key = `${g.id}${i}${c?.label ?? reviewing()}`;
    if (b.dataset.key !== key) { b.dataset.key = key; b.style.color = c ? tint(c.label) : ''; b.replaceChildren(g.moves[i].san, ...(c ? [icon(c.label)] : reviewing() ? [dots('small')] : [])); }
    const on = !noted && i + 1 === shown;
    if (on && !b.classList.contains('on')) reveal(b);
    b.classList.toggle('on', on);
  });
  drawSides();
  if (!g.clock || list.dataset.clock === g.id) return;
  list.dataset.clock = g.id;
  // White's time above Black's, with a bar that grows with it.
  list.querySelectorAll('small').forEach((s, n) => s.replaceChildren(...[2 * n, 2 * n + 1].filter((i) => g.moves[i]).map((i) => {
    const { spent } = g.clock.moves[i];
    const bar = el('i');
    bar.style.width = `${Math.max(3, Math.min(24, (spent / g.clock.base) * 540))}px`;
    return el('span', {}, bar, spentText(spent));
  })));
}

function drawGraph() {
  const n = g.fens.length - 1;
  const pts = g.evals.map((s, i) => s && [(i / n) * 100, 40 - pct(s) * 0.4]).filter(Boolean);
  $('graph').innerHTML = pts.length > 1 ? `<path d="M0 40L${pts.map((p) => p.join(' ')).join('L')}L${pts.at(-1)[0]} 40Z" fill="#e6e5dc"/><path d="M0 20H100" stroke="#86977f" stroke-width="1" vector-effect="non-scaling-stroke"/>` : '';
  const dots = g.comments.flatMap((c, i) => {
    if (!c || !LOUD.has(c.label) || !g.evals[i]) return [];
    const d = el('i');
    d.style.cssText = `left:${(i / n) * 100}%;top:${100 - pct(g.evals[i])}%;background:${LABELS[c.label][1]}`;
    return [d];
  });
  const cur = el('u');
  cur.style.left = `${(shown / n) * 100}%`;
  $('dots').replaceChildren(cur, ...dots);
  const have = g.evals.filter(Boolean).length + g.comments.filter(Boolean).length;
  const all = g.fens.length + g.moves.length;
  $('progress').style.width = `${(have / all) * 100}%`;
  $('progress').style.opacity = have >= all ? 0 : 1;
}

/** Goes to a game position and draws what the first sentence about it says. */
function go(ply) {
  pause();
  shown = at = Math.max(0, Math.min(g.moves.length, ply));
  path = []; noted = null; line = []; step = 0; say = null;
  const s = g.comments[at]?.says[0];
  if (s?.at === at) { say = s; line = s.line; }
  draw();
}

/** Puts one sentence on the board. */
function focus(s, animate = true) {
  pause();
  // When the board already shows the start of this line, it carries on from there.
  const from = s.path ?? [];
  const here = played(), whole = [...from, ...s.line];
  const joins = s.at === at && here.length > 0 && here.length >= from.length && here.length <= whole.length && here.every((m, i) => m.san === whole[i].san);
  const done = joins ? here.length - from.length : 0;
  say = s; at = s.at; path = from; line = s.line; step = animate ? done : 0;
  if (!noteNow()?.says.includes(s) && !(noted && joins)) { noted = null; shown = at; }
  draw();
  if (animate && step < line.length) playLine(done ? 300 : 1100);
}

function playLine(delay = 0) {
  pause();
  if (step >= line.length) step = 0;
  const tick = () => {
    step++;
    timer = step < line.length ? setTimeout(tick, 950) : null;
    draw();
  };
  timer = setTimeout(tick, delay);
  draw();
}
function pause() { clearTimeout(timer); timer = null; }

function dragged(from, to) {
  const m = new Chess(fenNow()).move({ from, to, promotion: 'q' });
  add(at, [...played(), { san: m.san, from, to, color: m.color, fen: m.after }]);
}

/* ---------- Side lines: moves the user tries that are not the game's ---------- */

/** The moves from the game to this one. */
const pathOf = (n) => (n ? [...pathOf(n.up), n] : []);
const depth = (n) => n.at + pathOf(n).length;

/** The side line move these moves lead to from a game position, created where it is new. */
function branch(from, moves) {
  let up = null, kids = g.sides[from] ??= [];
  for (const { san, from: a, to, color, fen } of moves) {
    let n = kids.find((k) => k.san === san);
    if (!n) kids.push(n = { san, from: a, to, color, fen, at: from, up, kids: [] });
    up = n; kids = n.kids;
  }
  return up;
}

/** Plays moves from a game position: along the game as far as they are its own, then as a side line. */
function add(from, moves) {
  while (moves.length && g.moves[from]?.san === moves[0].san) { from++; moves = moves.slice(1); }
  if (moves.length) visit(branch(from, moves)); else go(from);
}

/** Goes to a side line move and draws what the first sentence about it says. */
function visit(n) {
  pause();
  at = shown = n.at; path = pathOf(n); noted = n;
  line = []; step = 0; say = null;
  const s = n.note?.says[0];
  if (s?.path.length === path.length) { say = s; line = s.line; }
  if (!n.note && !n.busy && !n.error) grade(n);
  draw();
}

const ungraded = new Map(); // last move of a line -> its game
let soon = null;
/** Has Claude grade the moves up to this one. Moves played quickly after each other go together. */
function grade(n) {
  for (const m of pathOf(n)) { ungraded.delete(m); if (!m.note) { m.busy = true; m.error = ''; } }
  ungraded.set(n, g);
  clearTimeout(soon);
  soon = setTimeout(() => { for (const [last, game] of ungraded) sendSide(last, game); ungraded.clear(); }, 500);
}

const postSide = (game, n, more) => fetch('/api/side', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: game.id, at: n.at, moves: pathOf(n).map((m) => m.san), ...more }) });

async function sendSide(last, game) {
  const nodes = pathOf(last);
  let error = '';
  try {
    await readStream(await postSide(game, last), (e) => {
      if (e.type === 'error') { error = e.message; return; }
      const n = nodes[e.moves.length - 1];
      if (n.note) return;
      giveNote(n, e.note);
      if (g !== game) return;
      if (n === noted && !say && !line.length) visit(n); else drawMoves();
    });
  } catch (e) { error = e.message; }
  for (const n of nodes) if (!n.note) { n.busy = false; n.error = error || 'No note came back. Try again.'; }
  if (g === game) { drawMoves(); if (noted?.error) drawNote(); }
}

/** Ties a note's sentences to the position in the side line that each one starts from. */
function giveNote(n, note) {
  const nodes = pathOf(n);
  for (const s of note.says) { s.path = nodes.slice(0, s.at - n.at); s.at = n.at; }
  n.note = note; n.busy = false; n.error = '';
}

function drop(n) {
  g.sides[n.at] = g.sides[n.at].filter((k) => k !== n);
  for (const m of ungraded.keys()) if (pathOf(m)[0] === n) ungraded.delete(m);
  postSide(g, n, { drop: true });
  if (path[0] === n || pathOf(noted)[0] === n) go(n.at); else drawMoves();
}

function connect() {
  closeStream?.abort();
  const stop = closeStream = new AbortController();
  const game = g;
  g.error = '';
  g.done = false;
  g.opened = performance.now();
  const on = (e) => {
    if (g !== game) return;
    if (e.type === 'players') {
      g.players = e;
      if (e.black.name.toLowerCase() === user.toLowerCase()) side = 'black';
      drawPlayers();
    } else if (e.type === 'game') {
      g.fens = e.fens; g.moves = e.moves;
      waitHome(false);
      $('review').hidden = false; $('home').hidden = true;
      board.redrawAll();
      drawSummary();
      go(shown);
    } else if (e.type === 'openings') {
      g.openings = e.names;
      if (shown <= 14) drawNote();
    } else if (e.type === 'clock') {
      g.clock = e;
      drawMoves(); drawClock();
    } else if (e.type === 'chat') {
      if (!g.chat.length) g.chat = e.chat;
      drawChat();
    } else if (e.type === 'sides') {
      for (const { at: from, moves, note } of e.sides) {
        const c = new Chess(g.fens[from]);
        const n = branch(from, moves.map((san) => { const m = c.move(san); return { san, from: m.from, to: m.to, color: m.color, fen: m.after }; }));
        if (note && !n.note) giveNote(n, note);
      }
      drawMoves();
    } else if (e.type === 'eval') {
      g.lines[e.at] = e.lines;
      g.evals[e.at] = e.lines[0].score;
      if (e.at === at && !played().length) { drawBar(fenNow()); drawLines(fenNow()); }
      later();
    } else if (e.type === 'comment') {
      const had = g.comments[e.ply];
      if (had) { // only a remark can be new
        had.says.push(...e.says.slice(had.says.length));
        if (e.ply === shown) drawNote();
        return;
      }
      g.comments[e.ply] = e;
      if (e.ply === shown && !noted && !say && !line.length) go(shown);
      else later();
    } else if (e.type === 'accuracy') { g.accuracy = e; drawStats(); }
    else if (e.type === 'summary') { g.summary = e.parts; drawSummary(); }
    else if (e.type === 'elo') { g.elo = e.ratings; drawStats(); }
    else if (e.type === 'done') { g.done = true; drawStats(); drawMoves(); drawNote(); if (performance.now() - g.opened > 5000) play('notify'); }
    else if (e.type === 'error') { g.error = e.message; drawNote(); drawSummary(); drawStats(); if (g.fens.length) { drawMoves(); drawLines(fenNow()); } }
  };
  drawNote();
  drawSummary();
  drawStats();
  if (g.fens.length) { drawMoves(); drawLines(fenNow()); } else waitHome(true);
  fetch(`/api/review?id=${g.id}&user=${encodeURIComponent(player())}`, { signal: stop.signal })
    .then((r) => readStream(r, on))
    .catch((e) => {
      if (stop.signal.aborted || g !== game) return;
      if (g.fens.length) { g.error = 'Connection lost.'; drawSummary(); drawStats(); drawMoves(); drawLines(fenNow()); return drawNote(); }
      waitHome(false);
      $('home-error').textContent = e.message; $('home-error').hidden = false;
    });
}

let pending = false;
function later() {
  if (pending) return;
  pending = true;
  requestAnimationFrame(() => { pending = false; if (g?.fens.length) { drawMoves(); drawGraph(); } });
}

// Ratings differ between the sites. The game's own site is shown until the switch is used.
const scale = () => localStorage.scale ?? g.players?.site ?? site;
$('scale').onchange = (e) => { localStorage.scale = e.target.value; drawStats(); };

/** A player's name, which leads to their recent games. */
const nameOf = (s, className = '') => el(s.user ? 'a' : 'span', { className: `${s.user ? 'name ' : ''}${className}`, textContent: s.name, title: s.user ? `${s.name}'s games` : s.name, ...(s.user && { href: `#${s.user}` }) });

function drawPlayers() {
  const p = g.players;
  if (!p) return;
  const [w, b] = p.result.includes('-') ? p.result.split('-') : [];
  const RESULT = { 1: ['win', 'Won'], 0: ['loss', 'Lost'], '1/2': ['draw', 'Draw'] };
  const row = (s, score) => [nameOf(s), ...(s.rating ? [el('span', { textContent: s.rating })] : []),
    ...(RESULT[score] ? [el('span', { className: RESULT[score][0], textContent: RESULT[score][1] })] : []), el('span', { className: 'taken' })];
  $(side === 'white' ? 'bottom' : 'top').replaceChildren(...row(p.white, w));
  $(side === 'white' ? 'top' : 'bottom').replaceChildren(...row(p.black, b));
  drawTaken();
  drawClock();
  drawStats();
}

const WORTH = { p: 1, b: 3, n: 3, r: 5, q: 9 };
const FULL = { p: 8, b: 2, n: 2, r: 2, q: 1 };
const PIECE = { p: 'pawn', b: 'bishop', n: 'knight', r: 'rook', q: 'queen' };
/** Beside each player, the pieces they have taken, and how far ahead in material they are. */
function drawTaken() {
  if (!g.fens.length || !g.players) return;
  const placed = fenNow().split(' ')[0];
  const count = (p, color) => placed.split(color === 'white' ? p.toUpperCase() : p).length - 1;
  const sum = (color) => Object.keys(WORTH).reduce((n, p) => n + WORTH[p] * count(p, color), 0);
  for (const [row, mine, foe] of [['bottom', side, side === 'white' ? 'black' : 'white'], ['top', side === 'white' ? 'black' : 'white', side]]) {
    // Pieces beyond the first set are promoted pawns, which were not taken.
    const promoted = ['b', 'n', 'r', 'q'].reduce((n, p) => n + Math.max(0, count(p, foe) - FULL[p]), 0);
    const taken = Object.keys(WORTH).map((p) => [PIECE[p], Math.max(0, FULL[p] - count(p, foe) - (p === 'p' ? promoted : 0))]).filter(([, n]) => n);
    const ahead = sum(mine) - sum(foe);
    const box = $(row).querySelector('.taken');
    box.setAttribute('role', 'img');
    box.ariaLabel = `Taken: ${taken.map(([p, n]) => `${n} ${p}${n > 1 ? 's' : ''}`).join(', ') || 'nothing'}${ahead > 0 ? `, ahead by ${ahead}` : ''}`;
    box.replaceChildren(...taken.map(([p, n]) => el('span', { className: 'cg-wrap' }, ...Array.from({ length: n }, () => el('piece', { className: `${p} ${foe}` })))), ...(ahead > 0 ? [`+${ahead}`] : []));
  }
}

/** Accuracy and Elo for both players, above the moves. */
function drawStats() {
  const p = g.players;
  if (!p) return;
  const elo = g.elo?.[scale()];
  const cell = (value) => el('b', { textContent: value ?? '' });
  const number = (value, known) => (known || !reviewing() ? cell(value) : el('b', {}, dots()));
  const pctOf = (c) => (g.accuracy?.[c] != null ? `${g.accuracy[c].toFixed(1)}%` : '');
  $('numbers').replaceChildren(
    el('span'), nameOf(p.white, 'who white'), nameOf(p.black, 'who black'),
    el('span', { textContent: 'Accuracy' }), number(pctOf('w'), g.accuracy), number(pctOf('b'), g.accuracy),
    elo ? el('button', { textContent: 'Playing strength', title: 'Explain the estimates', onclick: () => askChat(`Explain the playing strength on ${scale() === 'lichess' ? 'Lichess' : 'Chess.com'}: ${elo.b == null ? elo.w : `${elo.w} for White and ${elo.b} for Black`}.`, 'strength') })
      : el('span', { textContent: 'Playing strength' }), number(elo?.w, elo), number(elo?.b, elo),
  );
  $('scale').hidden = !g.elo;
  for (const i of $('scale').querySelectorAll('input')) i.checked = i.value === scale();
}

function drawSummary() {
  const box = $('summary');
  if (g.summary) {
    return box.replaceChildren(...g.summary.flatMap(({ t, ply }) => [ply ? el('span', { textContent: t, title: `${num(ply)} ${g.moves[ply - 1].san}`, tabIndex: 0, role: 'button', onclick: () => go(ply), onkeydown: (e) => { if (e.key === 'Enter') go(ply); } }) : t, ' ']));
  }
  if (!g.error) return box.replaceChildren(...(g.moves.length ? [el('span', { className: 'wait', style: 'display:block' }), el('span', { className: 'wait', style: 'display:block' })] : []));
  // While moves are still missing, the note already shows the error.
  const noted = g.moves.some((_, i) => !g.comments[i + 1]);
  box.replaceChildren(...(noted ? [] : [el('span', { className: 'error', textContent: g.error }), el('button', { textContent: 'Try again', onclick: connect })]));
}

$('ask').onsubmit = (e) => {
  e.preventDefault();
  const question = $('question').value.trim();
  if (!question || g.asking) return;
  $('question').value = '';
  askChat(question);
};

async function askChat(question, about) {
  if (g.asking) return;
  const game = g;
  const turn = { question, says: [], busy: true };
  g.chat.push(turn);
  g.asking = true;
  drawChat();
  const moved = () => `${at}/${played().map((m) => m.san)}/${shown}`;
  let here = moved();
  try {
    const res = await fetch('/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: g.id, question, about, at, moves: played().map((m) => m.san) }) });
    await readStream(res, (s) => {
      if (s.type === 'error') { turn.error = s.message; return; }
      turn.says.push(s);
      if (g !== game) return;
      // Show the first sentence that has something to draw, unless the user has moved on.
      if (here && moved() === here && (s.line.length || s.arrows.length || s.squares.length)) { here = null; focus(s); } else drawChat();
    });
  } catch (err) { turn.error = err.message; }
  turn.busy = game.asking = false;
  if (g === game) drawChat();
}

$('back').onclick = () => { location.hash = player(); };
$('first').onclick = () => go(0);
$('last').onclick = () => go(g.moves.length);
$('prev').onclick = () => back();
$('next').onclick = () => forward();
const drawSound = () => { $('sound').textContent = soundOn() ? '🔊︎' : '🔇︎'; $('sound').setAttribute('aria-pressed', soundOn()); };
$('sound').onclick = () => { toggleSound(); drawSound(); };
drawSound();
$('flip').onclick = () => { side = side === 'white' ? 'black' : 'white'; drawPlayers(); draw(); };
$('spent').onclick = (e) => {
  const r = $('spent').getBoundingClientRect();
  go(Math.floor(((e.clientX - r.left) / r.width) * g.moves.length) + 1);
};
// Dropping a piece where it can't go.
let lifted = null;
$('board').addEventListener('pointerdown', (e) => {
  const key = board.getKeyAtDomPos([e.clientX, e.clientY]);
  const piece = e.button === 0 && key && board.state.pieces.get(key);
  lifted = piece && piece.color === board.state.turnColor ? { key, dests: board.state.movable.dests?.get(key) ?? [] } : null;
}, true);
document.addEventListener('pointerup', (e) => {
  const key = lifted && board.getKeyAtDomPos([e.clientX, e.clientY]);
  if (key && key !== lifted.key && !lifted.dests.includes(key)) play('illegal');
  lifted = null;
}, true);
$('graph-row').onclick = (e) => {
  const r = $('graph-row').getBoundingClientRect();
  go(Math.round(((e.clientX - r.left) / r.width) * g.moves.length));
};

/** One move back or forward, along the side line when in one. */
function back() {
  if (!noted) go(shown - 1);
  else if (noted.up) visit(noted.up);
  else go(noted.at);
}
function forward() {
  if (!noted) go(shown + 1);
  else if (noted.kids.length) visit(noted.kids[0]);
}

document.addEventListener('keydown', (e) => {
  if (!g?.fens.length || $('review').hidden || e.target.matches('input') || e.ctrlKey || e.metaKey || e.altKey) return;
  const says = noteNow()?.says ?? [];
  const i = says.indexOf(say);
  const act = {
    ArrowLeft: back, ArrowRight: forward, Home: () => go(0), End: () => go(g.moves.length),
    ArrowDown: () => says.length && focus(says[Math.min(i + 1, says.length - 1)]),
    ArrowUp: () => says.length && focus(says[Math.max(i - 1, 0)]),
    ' ': () => line.length && (timer ? (pause(), draw()) : playLine()),
  }[e.key];
  if (act && !(e.key === ' ' && e.target.matches('button, .say'))) { e.preventDefault(); act(); }
});

function route() {
  const link = location.hash.startsWith('#import=') && location.hash.slice(1);
  const [name, id] = link ? [] : decodeURIComponent(location.hash.slice(1)).split('/');
  pause();
  if (name) setPlayer(name);
  if (id) {
    g = { id, fens: [], moves: [], evals: [], lines: [], comments: [], chat: [], sides: [] };
    at = shown = step = 0; path = []; line = []; say = noted = null; side = 'white';
    $('moves').replaceChildren(); $('moves').dataset.clock = $('moves').dataset.sides = ''; $('chat').dataset.key = $('lines').dataset.key = heard = '';
    $('lines').replaceChildren(); $('numbers').replaceChildren(); $('scale').hidden = $('clock').hidden = true; $('times').dataset.key = ''; open.clear();
    connect();
    return;
  }
  closeStream?.abort();
  g = null;
  $('review').hidden = true; $('home').hidden = false;
  waitHome(false);
  if (link) openLink(link);
  else if (name && listed !== name) loadGames();
  else if (!name) $('user').focus();
}
addEventListener('hashchange', route);
new ResizeObserver(() => { if ($('board-box').clientWidth) board.redrawAll(); }).observe($('board-box'));
if (!location.hash && user) location.hash = player(); else route();
