// A first guess at a game's level, for Claude to start from. It compares the size and depth of the errors, the
// speed of play and the time control with about 800 Chess.com games of known rating (known-games.json), weighted so that
// blitz and slower games count the same at every level.
import fs from 'node:fs';
import path from 'node:path';

const KNOWN = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'known-games.json'), 'utf8'));
// How much each measurement counts when looking for similar games, in the order features() returns them.
const WEIGHT = [1.5, 1.2, 0.5, 0.4, 0.5, 0.2, 1, 0.8, 0.5, 0.5, 0.7, 0.7, 0.4, 0.4, 1.5, 0.6, 1, 0.2, 0.2, 0.2];

const mean = (l) => l.reduce((a, b) => a + b, 0) / l.length;
const median = (l) => { const s = [...l].sort((a, b) => a - b), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

/** Seconds a player has for a 40-move game. */
function budget(control) {
  if (!/^\d+(\+\d+)?$/.test(control)) return 600;
  const [start, inc] = control.split('+').map(Number);
  return inc === undefined ? start : Math.max(10, start + 40 * inc);
}

/** moves: [{ san, color, kind, loss, best, time }], of which only those of `color` count, if given. The order must match known-games.json. */
export function features({ control, ending, result, moves }, color) {
  const mine = (m) => !color || m.color === color;
  const own = moves.filter(mine);
  const real = own.filter((m) => m.kind !== 'none'), n = real.length;
  const share = (kind) => (real.filter((m) => m.kind === kind).length + 0.15) / (n + 3);
  const shrink = (x, usual) => (x * n + usual * 8) / (n + 8); // few decisions say little
  const base = budget(control);
  let times = moves.slice(8).filter(mine).map((m) => m.time).filter((t) => t != null);
  if (!times.length) times = [5];
  const early = moves.slice(0, 20).filter((m) => mine(m) && m.kind !== 'none').map((m) => Math.min(m.loss, 30));
  const fast = real.filter((m) => (m.time ?? 0) <= base / 100).map((m) => m.loss);
  let errors = 0, unpunished = 0;
  moves.forEach((m, i) => {
    if (i + 1 < moves.length && mine(moves[i + 1]) && m.loss >= 10 && m.kind !== 'none') { errors++; if (moves[i + 1].loss >= 8) unpunished++; }
  });
  const avgTime = mean(times);
  const mate = moves.at(-1).san.includes('#'), late = !mate && /time/i.test(ending);
  return [
    Math.log(shrink(n ? mean(real.map((m) => Math.min(m.loss, 40))) : 5, 5)),
    share('oversight'), share('tactic'), share('subtle'), share('only-quiet'), share('only-capture'),
    shrink(n ? real.filter((m) => m.best).length / n : 0.4, 0.45),
    Math.log(shrink(real.filter((m) => m.loss >= 10).length / Math.max(n, 1), 0.12)),
    (unpunished + 0.5) / (errors + 1.5),
    Math.log(base), Math.log(((median(times) + 1) / base) * 100), Math.log(((avgTime + 1) / base) * 100),
    Math.sqrt(mean(times.map((t) => (t - avgTime) ** 2))) / (avgTime + 1),
    Math.log(moves.length), Math.log(shrink(early.length ? mean(early) : 3, 4) + 0.3), n / (own.length || 1),
    shrink(fast.length ? mean(fast) : 5, 5),
    +mate, +(!mate && !late && result !== '1/2-1/2'), +late,
  ];
}

/** { level, similar }: a rough Chess.com rating, and the ratings of the eight most similar games. For one player's moves only if color is given. */
function compare(game, color) {
  const all = features(game, color);
  const x = KNOWN.use.map((j, i) => (all[j] - KNOWN.mean[i]) / KNOWN.sd[i]);
  let level = KNOWN.bias;
  const near = KNOWN.games.map(([rating, weight, ...z]) => {
    let plain = 0, weighted = 0;
    z.forEach((v, i) => { const d = (v - x[i]) ** 2; plain += d; weighted += d * WEIGHT[KNOWN.use[i]] ** 2; });
    level += weight * Math.exp(-KNOWN.gamma * plain);
    return [weighted, rating];
  });
  const similar = near.sort((a, b) => a[0] - b[0]).slice(0, 8).map((g) => Math.round(g[1] / 10) * 10).sort((a, b) => a - b);
  return { level: Math.max(100, Math.min(3300, level)), similar };
}

/** compare() for the whole game, with sides: the level that each player's moves alone point to. */
export const measure = (game) => ({ ...compare(game), sides: { w: compare(game, 'w').level, b: compare(game, 'b').level } });
