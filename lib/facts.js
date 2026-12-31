// Board facts computed in code, so Claude explains positions from ground truth instead of guessing.
import { Chess } from 'chess.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' };
const SIDE = { w: 'White', b: 'Black' };
const FILES = 'abcdefgh';
export const other = (c) => (c === 'w' ? 'b' : 'w');

const pieces = (c) => c.board().flat().filter(Boolean);

/** The same position with the other side to move, or null when that is not a legal position. */
export function passTurn(fen) {
  const c = new Chess(fen);
  if (c.inCheck()) return null;
  const f = fen.split(' ');
  f[1] = other(f[1]);
  f[3] = '-';
  try { return new Chess(f.join(' ')).fen(); } catch { return null; }
}

/** Material the side to move wins by starting captures on a square (0 if none pay). */
function gain(c, square) {
  const target = c.get(square);
  if (!target) return 0;
  const caps = c.moves({ verbose: true }).filter((m) => m.to === square && m.captured)
    .sort((a, b) => VALUE[a.piece] - VALUE[b.piece]);
  if (!caps.length) return 0;
  c.move(caps[0]);
  const net = VALUE[target.type] - gain(c, square);
  c.undo();
  return Math.max(0, net);
}

/** Pieces of `color` the opponent could profitably capture if it were their move. */
function loose(fen, color) {
  const f = fen.split(' ')[1] === color ? passTurn(fen) : fen;
  if (!f) return [];
  const c = new Chess(f);
  return pieces(c).filter((p) => p.color === color && p.type !== 'k')
    .map((p) => ({ ...p, net: gain(c, p.square) })).filter((p) => p.net > 0);
}

/** If the move just played (leading to fenAfter) offers material, returns the piece offered. */
export function sacrifice(move, fenAfter) {
  const c = new Chess(fenAfter);
  const color = move.color;
  const got = move.captured ? VALUE[move.captured] : 0;
  const offers = pieces(c).filter((p) => p.color === color && !'pk'.includes(p.type))
    .map((p) => ({ square: p.square, type: p.type, net: gain(c, p.square) - got }))
    .filter((p) => p.net >= 2).sort((a, b) => b.net - a.net);
  if (!offers.length) return null;
  const capture = c.moves({ verbose: true }).filter((m) => m.to === offers[0].square)
    .sort((a, b) => VALUE[a.piece] - VALUE[b.piece])[0];
  return { ...offers[0], name: NAME[offers[0].type], capture: capture.san, fen: capture.after };
}

function pawns(c, color) {
  const mine = pieces(c).filter((p) => p.type === 'p' && p.color === color);
  const theirs = pieces(c).filter((p) => p.type === 'p' && p.color !== color);
  const file = (p) => FILES.indexOf(p.square[0]);
  const rank = (p) => +p.square[1];
  const ahead = (a, b) => (color === 'w' ? rank(b) > rank(a) : rank(b) < rank(a));
  const passed = mine.filter((p) => !theirs.some((t) => Math.abs(file(t) - file(p)) <= 1 && ahead(p, t)));
  const isolated = mine.filter((p) => !mine.some((q) => Math.abs(file(q) - file(p)) === 1));
  const doubled = mine.filter((p) => mine.some((q) => q !== p && file(q) === file(p)));
  const s = (l) => l.map((p) => p.square).join(',');
  return [passed.length && `passed ${s(passed)}`, isolated.length && `isolated ${s(isolated)}`, doubled.length && `doubled ${s(doubled)}`].filter(Boolean);
}

function pins(c, color) {
  const king = pieces(c).find((p) => p.type === 'k' && p.color === color)?.square;
  if (!king) return [];
  const out = [];
  const [kf, kr] = [FILES.indexOf(king[0]), +king[1]];
  for (const [df, dr] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
    let shield = null;
    for (let f = kf + df, r = kr + dr; f >= 0 && f < 8 && r >= 1 && r <= 8; f += df, r += dr) {
      const p = c.get(FILES[f] + r);
      if (!p) continue;
      if (!shield) { if (p.color !== color) break; shield = { ...p, square: FILES[f] + r }; continue; }
      if (p.color !== color && (p.type === 'q' || p.type === (df && dr ? 'b' : 'r'))) out.push(`${NAME[shield.type]} ${shield.square} pinned to king by ${FILES[f]}${r}`);
      break;
    }
  }
  return out;
}

/** Short factual description of a position. */
export function describe(fen) {
  const c = new Chess(fen);
  const all = pieces(c);
  const lines = [];
  for (const color of ['w', 'b']) {
    const own = all.filter((p) => p.color === color);
    lines.push(`${SIDE[color]}: ` + ['k', 'q', 'r', 'b', 'n', 'p'].map((t) => {
      const s = own.filter((p) => p.type === t).map((p) => p.square).join(',');
      return s && `${t.toUpperCase()} ${s}`;
    }).filter(Boolean).join('; '));
  }
  const sum = (color) => all.filter((p) => p.color === color && p.type !== 'k').reduce((n, p) => n + VALUE[p.type], 0);
  const diff = sum('w') - sum('b');
  const notes = [diff === 0 ? 'material equal' : `${diff > 0 ? 'White' : 'Black'} up ${Math.abs(diff)} in material`];
  if (c.inCheck()) notes.push(`${SIDE[c.turn()]} is in check`);
  for (const color of ['w', 'b']) {
    const own = [];
    const l = loose(fen, color);
    if (l.length) own.push(`can lose ${l.map((p) => `${NAME[p.type]} ${p.square}`).join(', ')} to a capture`);
    own.push(...pins(c, color), ...pawns(c, color));
    const home = color === 'w' ? '1' : '8';
    const asleep = all.filter((p) => p.color === color && ((p.type === 'n' && 'bg'.includes(p.square[0])) || (p.type === 'b' && 'cf'.includes(p.square[0]))) && p.square[1] === home);
    if (asleep.length) own.push(`undeveloped ${asleep.map((p) => p.square).join(',')}`);
    const rights = c.getCastlingRights(color);
    if (rights.k || rights.q) own.push('may still castle');
    if (own.length) notes.push(`${SIDE[color]}: ${own.join('; ')}`);
  }
  return `${lines.join(' | ')}\n  ${notes.join('. ')}`;
}
