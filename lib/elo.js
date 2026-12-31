// Claude's Elo estimate: it compares a game with reference games of known rating, move by move and by how
// hard each decision was.
import fs from 'node:fs';
import path from 'node:path';
import { ask, standIn } from './ai.js';
import { tally } from './complexity.js';
import { measure } from './evidence.js';
import { parseLine } from './visual.js';

const MARK = { oversight: '[oversight]', tactic: '[missed short]', subtle: '[missed deep]', 'only-quiet': '[only move, quiet]', 'only-capture': '[only move]' };

/** Seconds spent on each move, from the clock times in the PGN. Empty when it has none. */
export function moveTimes(pgn) {
  const clock = [...pgn.matchAll(/%clk (\d+):(\d+):([\d.]+)/g)].map((m) => +m[1] * 3600 + +m[2] * 60 + +m[3]);
  const inc = Number(pgn.match(/\[TimeControl "\d+\+(\d+)"\]/)?.[1] ?? 0);
  return clock.map((c, i) => (i < 2 ? null : Math.max(0, Math.round(clock[i - 2] - c + inc))));
}

/** How both sides coped with the hard decisions. moves: [{ color, kind }]. */
function tallies(moves) {
  const real = moves.filter((m) => m.kind !== 'none');
  const share = (...kinds) => Math.round((100 * real.filter((m) => kinds.includes(m.kind)).length) / (real.length || 1));
  return `${tally(moves, 'w')}\n${tally(moves, 'b')}\n`
    + `Both sides together: ${share('oversight')}% of real decisions were plain oversights, ${share('oversight', 'tactic')}% oversights or missed short sequences`;
}

/** One game as text. moves: [{ san, color, kind, time, note }]. */
export function record({ control, ending, moves }) {
  const text = moves.map((m, i) => [
    i % 2 ? '' : `${i / 2 + 1}.`, m.san, m.time == null ? '' : ` ${m.time}s`, MARK[m.kind] ? ` ${MARK[m.kind]}` : '', m.note ? ` (${m.note})\n` : '',
  ].join('')).join(' ');
  return `Time control ${control}. ${ending}\n${text}\n${tallies(moves)}`;
}

const REFERENCES = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'references.json'), 'utf8'))
  .map((r) => `### White ${r.white}, Black ${r.black}\n${record(r)}`).join('\n\n');

const TYPICAL = `Typical share of real decisions, both sides together, that were plain oversights (and oversights or missed short sequences):
  below 450: 22% (25%), most games 12 to 42
  450 to 850: 12% (15%), most games 5 to 31
  850 to 1250: 8% (11%), most games 3 to 19
  1250 to 1650: 7% (9%), most games 2 to 16
  1650 to 2150: 5% (7%), most games 1 to 14
  2150 to 2550: 3% (5%), most games 0 to 11
  2550 to 2950: 2% (3%), most games 0 to 7
  above 2950: 2% (2%), most games 0 to 6`;

const SYSTEM = `You estimate the Chess.com ratings of two players from one game.

Each move is given with the seconds spent on it. A mark in brackets says how hard the decision was, measured by how deep a chess engine must look:
[oversight] an error that is visible at once
[missed short] an error that takes a short sequence to see
[missed deep] an error that only deep calculation shows
[only move] the only good move, a capture
[only move, quiet] the only good move, and not a capture
no mark: a routine decision, where several moves were fine or the choice was automatic

How to judge:
- Compare the game with the reference games below, which have known ratings from beginner to grandmaster. Find the level whose moves look most alike: the opening, the plans, the kinds of errors, what goes unpunished, and how good the moves are for the time spent. Ratings between and beyond the references are fine.
- Rate the two players separately, each on their own moves alone: how strongly did this player play in this game? First find the level of the game as a whole, then ask for each player whether their own moves fit that level or belong to another one.
- There is no limit on how far apart the two ratings are. Often both played about equally well, and then the ratings are close. But when one player keeps going wrong while the other makes almost no errors, finds the hard moves and punishes the mistakes, they can be 500, 1000 or even 2000 apart. Do not pull them together because players are usually paired with opponents of similar rating.
- In a lopsided game the weaker player is the easy one to rate. The usual mistake is to rate the stronger one far too low, on average 500, because the opponent's blunders make the whole game look weak and end it before many hard decisions come up. Never lower a player for the opponent's errors. Judge the stronger player by how few errors they made, how directly they used the opponent's, and how sound the opening, the plans and the technique were for the time spent.
- Winning is not evidence of a gap by itself, and neither is one decisive error in a game that was otherwise equal. A winner who also let chances go or gave pieces away belongs near the loser's level.
- Routine good moves are weak evidence. Newcomers can play many of them in a row. Hard decisions, errors, and what the opponent failed to punish are strong evidence.
- ${TYPICAL}
  With under 25 real decisions the share is mostly luck, so lean on the moves. Above 2150 it separates levels only weakly: there, go by the opening, the plans and the depth of the ideas.
- The time control and fast play say nothing about level: beginners play blitz and masters play slow games. Judge the quality of the moves for the time that was available. Strong players in slow games still make some errors, so a few errors do not make such a game intermediate.
- The game comes with a measured comparison: an estimate made without seeing the moves, typically 350 off for a single game, and too close to the middle at both ends. Use it as your starting point, then move away from it, up or down, as far as the opening, the plans and the kind of errors in the moves justify. The same measurement on each player's moves alone is rougher and favours the winner. When the players really differ, it shows only about half the gap.
- Estimators drift to the middle, and that is the error to avoid. Asked without this warning, you put players rated 200 at 900 and players rated 3000 or more at 2100. When the evidence points below 800 or above 2200, commit to it: use the whole range from 100 to 3300.

Reply with one JSON object on one line and nothing else, where game is the level of the game as a whole:
{"game":1250,"white":1200,"black":1300}

Reference games:

${REFERENCES}`;

const MODELS = ['opus', 'sonnet']; // the second only when the first is not available
const clamp = (v) => Math.max(100, Math.min(3300, v));
const round = (v, step = 10) => Math.round(clamp(v) / step) * step;

/**
 * Claude stays too close to the middle, and more so in blitz. These curves, points of [Claude's number, rating],
 * undo that, so that the estimates for all games of one rating average out near that rating. Fitted on 480 Chess.com games.
 */
const CURVES = {
  blitz: [[272, -612], [1281, 1095], [2130, 2418], [2830, 3239]],
  rapid: [[328, -288], [952, 876], [1559, 1927], [2423, 2838]],
};
function straighten(v, control) {
  const [base, inc] = String(control ?? '').split('+').map(Number);
  const curve = CURVES[base + 40 * (inc || 0) < 600 ? 'blitz' : 'rapid'];
  const above = curve.findIndex(([x]) => x >= v);
  const i = above < 0 ? curve.length - 1 : Math.max(1, above);
  const [[x0, y0], [x1, y1]] = [curve[i - 1], curve[i]];
  return clamp(y0 + ((v - x0) * (y1 - y0)) / (x1 - x0));
}

/**
 * Claude's two numbers as ratings on both sites, as far apart as the play of the two was. The Lichess line comes from
 * comparing 116 Lichess games with 298 Chess.com games of equal quality.
 */
export function ratings({ white, black }, control, measured) {
  // The curves only fit Claude. Another AI only says how far apart the players are, around the measured level.
  const half = (white - black) / 2;
  const [w, b] = measured === undefined ? [straighten(white, control), straighten(black, control)] : [clamp(measured + half), clamp(measured - half)];
  const lichess = (v) => round(345 + 0.892 * v);
  return {
    'chess.com': { w: round(w), b: round(b) },
    lichess: { w: lichess(w), b: lichess(b) },
  };
}

/** Claude's own two numbers. game: { control, ending, result, moves: [{ san, color, kind, loss, best, time, note }] }. */
export async function guess(game, model) {
  const { level, similar, sides } = measure(game);
  const prompt = `Estimate this game. If it has notes in parentheses, they are a coach's; the reference games have none.\n\n${record(game)}\n\n`
    + `Measured comparison with 700 games of known rating, by the size and depth of the errors and the speed of play: about ${round(level, 50)}. The eight most similar games were rated ${similar.join(', ')}. On White's moves alone: about ${round(sides.w, 50)}. On Black's moves alone: about ${round(sides.b, 50)}.`;
  const raw = parseLine((await ask({ system: SYSTEM, model, effort: 'high', prompt })).replaceAll('\n', ' '));
  return Number.isFinite(raw?.white) && Number.isFinite(raw?.black) ? raw : null;
}

/** What the estimate is made from: the moves, the notes already written about them, and how hard each decision was. */
export function gameRecord({ headers: h, moves }, pgn, comments, stats, hard) {
  const times = moveTimes(pgn);
  return {
    control: h.TimeControl ?? 'unknown',
    result: h.Result,
    // Names are left out so that a famous one can't sway Claude.
    ending: `${(h.Termination ?? '').replaceAll(h.White, 'White').replaceAll(h.Black, 'Black')} (${h.Result}).`,
    moves: moves.map((m, i) => ({
      san: m.san, color: m.color, kind: hard[i].kind, loss: stats[i].loss, best: stats[i].isBest, time: times[i],
      note: comments[i + 1]?.says.map((s) => s.t).join(' '),
    })),
  };
}

/** Judges both sides: { ratings, measured }, where measured tells that the level is the measured one. */
export async function estimateElo(game, level) {
  let failure;
  for (const model of MODELS) {
    try {
      const raw = await guess(game, model);
      if (raw) {
        const measured = standIn();
        const out = ratings(raw, game.control, measured ? level : undefined);
        if (game.moves.length < 2) for (const r of Object.values(out)) r.b = null;
        return { ratings: out, measured };
      }
    } catch (e) { failure = e; }
  }
  throw failure ?? new Error('The ratings could not be estimated. Try again.');
}

/** The evidence behind an estimate, for explaining it. basis comes from Review.measure(). */
export function evidence(elo, { kinds, level, similar, sides, measured }, moves) {
  const NAMES = { oversight: 'plain oversight', tactic: 'missed a short sequence', subtle: 'missed something deep', 'only-quiet': 'found the only good move, a quiet one', 'only-capture': 'found the only good move, a capture' };
  const list = moves.map((m, i) => ({ color: m.color, kind: kinds[i] }));
  const told = moves.flatMap((m, i) => (NAMES[kinds[i]] ? [`${i + 1}:${Math.ceil((i + 1) / 2)}${i % 2 ? '...' : '.'}${m.san} (${NAMES[kinds[i]]})`] : []));
  const site = (name, r) => `${name}: White ${r.w}, Black ${r.b ?? 'none'}`;
  return `Playing strength estimates for this one game. ${site('Chess.com', elo['chess.com'])}. ${site('Lichess', elo.lichess)}.
What they were made from:
${tallies(list)}
${TYPICAL}
Telling moves as position:move: ${told.join(', ') || 'none'}
Chess.com games with errors of similar size and depth and a similar speed of play point to about ${round(level, 50)}; the eight most similar were rated ${similar.join(', ')}. Measured the same way on one player's moves alone, which is rougher: White about ${round(sides.w, 50)}, Black about ${round(sides.b, 50)}.
${measured ? 'The measurement of the whole game is the middle between the two ratings. They are then moved apart as far as the play of the two differed in this game.' : `Claude judged the level of the game from this and from the moves themselves, then each player on their own moves, with no limit on how far apart the two can be. Last came a correction, because Claude's estimates are known to stay too close to the middle.`}`;
}
