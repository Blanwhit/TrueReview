// Claude returns sentences tied to moves on the board. This checks them against the rules of chess.
import { Chess } from 'chess.js';

const SQUARE = /^[a-h][1-8]$/;

/** Plays SAN moves from a fen, stopping at the first illegal one. */
export function play(fen, sans) {
  const c = new Chess(fen);
  const out = [];
  for (const s of Array.isArray(sans) ? sans : []) {
    try {
      const m = c.move(String(s).replace(/^\d+\.+\s*/, '').replace(/[?!]+$/, ''));
      out.push({ san: m.san, from: m.from, to: m.to, color: m.color, fen: m.after });
    } catch { break; }
  }
  return out;
}

/** Turns one raw sentence into what the page draws. `at` indexes game positions (0 = start). */
export function sentence(raw, at, fens) {
  if (!raw || typeof raw.t !== 'string' || !raw.t.trim() || !fens[at]) return null;
  return {
    t: raw.t.trim(),
    at,
    line: play(fens[at], raw.line).slice(0, 12),
    arrows: (Array.isArray(raw.arrows) ? raw.arrows : []).map(String)
      .filter((a) => SQUARE.test(a.slice(0, 2)) && SQUARE.test(a.slice(2)) && a.slice(0, 2) !== a.slice(2)).slice(0, 8),
    squares: (Array.isArray(raw.squares) ? raw.squares : []).map(String).filter((s) => SQUARE.test(s)).slice(0, 8),
  };
}

export function parseLine(line) {
  const a = line.indexOf('{'), b = line.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { return JSON.parse(line.slice(a, b + 1)); } catch { return null; }
}
