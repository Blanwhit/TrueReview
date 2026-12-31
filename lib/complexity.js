// How hard each decision was. For an error: how deep Stockfish must look before it shows, from a plain
// oversight to a subtle slip. For a good move: whether it was the only one, and whether it was a quiet one.
import { winPct } from './engine.js';

/** Depth from which the search sees the error and never changes its mind. */
function visibleFrom(before, after, color, loss) {
  const a = before[0].depths, b = after[0].depths;
  if (!a?.length) return null;
  const mine = (s) => (color === 'w' ? winPct(s) : 100 - winPct(s));
  const limit = Math.max(5, loss / 2);
  let from = 1;
  for (const s of a) {
    const reply = b?.length ? b.findLast((x) => x.depth < s.depth) ?? b[0] : after[0].score;
    if (mine(s) - mine(reply) < limit) from = s.depth + 1;
  }
  return from;
}

/** m: a move's numbers from Review.stats(). Returns { kind, text }. */
export function difficulty(m, mv, before, after) {
  const start = m.winAfter + m.loss;
  if (m.forced) return { kind: 'none', text: 'only legal move' };
  if (start < 8 || start > 92) return { kind: 'none', text: 'game already decided' };
  const only = m.second !== null && start - m.second >= 8;
  if (m.loss >= 10) {
    const depth = visibleFrom(before, after, mv.color, m.loss);
    const [kind, text] = depth === null ? ['error', 'error'] : depth <= 2 ? ['oversight', 'plain oversight, visible at once']
      : depth <= 5 ? ['tactic', 'missed a short sequence'] : ['subtle', 'subtle error, needs deep calculation to see'];
    return { kind, text: only ? `${text}; there was only one good move` : text };
  }
  if (m.obvious) return { kind: 'none', text: 'automatic' };
  if (only && m.loss < 5) {
    return mv.captured ? { kind: 'only-capture', text: 'only good move, a capture' } : { kind: 'only-quiet', text: 'only good move, and not a capture' };
  }
  return { kind: 'free', text: only ? 'missed the only fully good move' : 'several moves were fine' };
}

/** One line per side on how it coped with the hard decisions. */
export function tally(list, color) {
  const l = list.filter((d) => d.color === color);
  const n = (kind) => l.filter((d) => d.kind === kind).length;
  const real = l.filter((d) => d.kind !== 'none').length;
  return `${color === 'w' ? 'White' : 'Black'}: ${real} real decisions; errors: ${n('oversight')} plain oversights, ${n('tactic')} missed short sequences, ${n('subtle')} subtle; found ${n('only-quiet')} quiet and ${n('only-capture')} capturing only-moves`;
}
