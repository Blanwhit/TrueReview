// How both players used their time, read from the clock times in the game record.
import { Chess } from 'chess.js';
import { fmt } from './engine.js';
import { ask } from './ai.js';
import { parseLine, sentence } from './visual.js';

const SIDE = { w: 'White', b: 'Black' };
const PHASES = ['opening', 'middlegame', 'endgame'];

/** The phase a move is played in, from the position before it. */
export function phase(ply, fen) {
  const pieces = new Chess(fen).board().flat().filter((p) => p && !'pk'.includes(p.type)).length;
  return pieces <= 6 ? 'endgame' : ply <= 20 ? 'opening' : 'middlegame';
}

/** The player whose clock ran out, or undefined. Lichess says only "Time forfeit". */
const outOfTime = (h) => (/time/i.test(h.Termination ?? '') ? { '1-0': 'b', '0-1': 'w' }[h.Result] : undefined);

/** How the game ended, in words that name the loser. */
export function ending({ headers: h, fens }) {
  const loser = SIDE[{ '1-0': 'b', '0-1': 'w' }[h.Result]];
  const end = new Chess(fens.at(-1));
  let how;
  if (outOfTime(h)) how = `${loser} ran out of time and lost`;
  else if (end.isCheckmate()) how = `${loser} was checkmated`;
  else if (loser && /^normal$/i.test(h.Termination ?? '')) how = `${loser} resigned`;
  else if (end.isStalemate()) how = 'Drawn by stalemate';
  else how = (h.Termination ?? '').replaceAll(h.White, 'White').replaceAll(h.Black, 'Black');
  return `Result ${h.Result}. ${how}.`;
}

export const clockTime = (s) => {
  const t = Math.floor(s);
  const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, sec = String(t % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`;
};
const secs = (s) => (s < 10 ? `${s % 1 ? s.toFixed(1) : s}s` : s < 60 ? `${Math.round(s)}s` : clockTime(s));

/**
 * { base, inc, low, moves: [{ left, spent }], phases: [{ name, w, b }] } in seconds, or null when the game
 * has no clock times or was played over days. `low` is where a clock counts as nearly out.
 */
export function readClock({ headers: h, moves }, pgn) {
  const [, base, inc] = (h.TimeControl ?? '').match(/^(\d+)(?:\+(\d+))?$/) ?? [];
  const left = [...pgn.matchAll(/%clk (\d+):(\d+):([\d.]+)/g)].map((m) => +m[1] * 3600 + +m[2] * 60 + +m[3]);
  if (!+base || !moves.length || left.length !== moves.length) return null;
  const lichess = /lichess/i.test(h.Site ?? '');
  const clock = { base: +base, inc: +(inc ?? 0), low: Math.max(10, Math.min(60, base / 10)), tenths: left.some((l) => l % 1) };
  clock.moves = left.map((l, i) => {
    // Lichess starts each clock only after that player's first move.
    const spent = i < 2 ? (lichess ? 0 : clock.base + clock.inc - l) : left[i - 2] + clock.inc - l;
    return { left: l, spent: Math.max(0, Math.round(spent * 10) / 10) };
  });
  const at = moves.map((m, i) => phase(i + 1, m.before));
  clock.phases = PHASES.filter((name) => at.includes(name)).map((name) => {
    const sum = (c) => clock.moves.reduce((n, m, i) => n + (at[i] === name && moves[i].color === c ? m.spent : 0), 0);
    return { name, w: sum('w'), b: sum('b') };
  });
  return clock;
}

/** The time use of both players as facts for Claude. stats: the review's numbers per move. */
export function clockFacts(clock, { headers: h, moves }, evals, stats) {
  const at = moves.map((m, i) => phase(i + 1, m.before));
  const name = (i) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${moves[i].san}`;
  const swing = (i) => `${fmt(evals[i][0].score)} -> ${fmt(evals[i + 1][0].score)}`;
  const side = (c) => {
    const mine = moves.map((m, i) => i).filter((i) => moves[i].color === c);
    if (!mine.length) return '';
    const spent = (list) => list.reduce((n, i) => n + clock.moves[i].spent, 0);
    const before = (i) => (i < 2 ? clock.base : clock.moves[i - 2].left);
    const parts = clock.phases.map((p) => {
      const own = mine.filter((i) => at[i] === p.name);
      return own.length && `${p.name}: ${secs(spent(own))} on ${own.length} moves (${secs(spent(own) / own.length)} each), ${clockTime(clock.moves[own.at(-1)].left)} left after it`;
    }).filter(Boolean);
    const firstLow = mine.find((i) => clock.moves[i].left < clock.low);
    const errors = mine.filter((i) => stats[i].loss >= 10);
    const inTrouble = errors.filter((i) => before(i) < clock.low);
    const quick = errors.filter((i) => before(i) >= clock.base / 4 && clock.moves[i].spent <= Math.max(2, clock.base / 150));
    const long = [...mine].sort((a, b) => clock.moves[b].spent - clock.moves[a].spent).slice(0, 3).filter((i) => clock.moves[i].spent >= clock.base / 20);
    const list = (l, more = () => '') => l.slice(0, 5).map((i) => `${name(i)} in the ${at[i]} (${swing(i)}, ${secs(clock.moves[i].spent)}${more(i)})`).join('; ') || 'none';
    return [
      `${SIDE[c]}: ${parts.join('; ')}.`,
      `  In time trouble (under ${clockTime(clock.low)}): ${firstLow === undefined ? 'never' : `from ${name(firstLow)} in the ${at[firstLow]}`}. Lowest clock: ${clockTime(Math.min(...mine.map((i) => clock.moves[i].left)))}.`,
      `  Errors made in time trouble: ${list(inTrouble)}`,
      `  Errors played almost at once with plenty of time left: ${list(quick)}`,
      `  Longest thinks: ${list(long, (i) => `, ${clockTime(clock.moves[i].left)} left`)}`,
    ].join('\n');
  };
  return `Clock: each side started with ${clockTime(clock.base)}${clock.inc ? ` and gained ${clock.inc}s per move` : ''}.\n${side('w')}\n${side('b')}${outOfTime(h) ? `\n${SIDE[outOfTime(h)]}'s clock ran out, which ended the game.` : ''}`;
}

const REMARKS = `You add remarks about time to the notes of a chess review. You get the moves where the clock may have mattered, with facts and the note each already has. The facts are the truth.

Write a remark only where time really mattered to the game and the remark teaches something: a long think that led to time trouble later, above all on a move that needed no thought; a long think that still ended in a serious error; an error made because the clock was nearly out; a serious error played almost at once with plenty of time left. Skip every other move, and skip a move whose note already talks about time. At most four remarks for the whole game, the most important ones, and none at all is a good answer.

Each remark is one plain sentence, at most 35 words, that says how long the move took and what followed or what would have been wiser, for example "White took three minutes on this move, which led to severe time trouble in the endgame, although recapturing the knight was the obvious choice." or "Black played this in one second with nine minutes left, too fast to see the fork." Call a move easy or obvious only if the facts do, and mention later time trouble only if the facts do. Do not repeat the note. Say White and Black, no evaluations.

Answer with one JSON object per line and nothing else, or with {} when there is nothing to add:
{"ply":45,"t":"..."}`;

/** The moves where a clock may have mattered, as facts for Claude. */
export function clockMoments(clock, { headers: h, moves }, evals, stats, comments) {
  const name = (i) => `${Math.floor(i / 2) + 1}${i % 2 ? '...' : '.'}${moves[i].san}`;
  const where = (i) => phase(i + 1, moves[i].before);
  const before = (i) => (i < 2 ? clock.base : clock.moves[i - 2].left);
  const out = [];
  for (const c of ['w', 'b']) {
    const mine = moves.map((m, i) => i).filter((i) => moves[i].color === c);
    const low = mine.find((i) => clock.moves[i].left < clock.low);
    const flagged = outOfTime(h) === c;
    const long = [...mine].sort((a, b) => clock.moves[b].spent - clock.moves[a].spent).slice(0, 3).filter((i) => clock.moves[i].spent >= clock.base / 15);
    for (const i of mine) {
      const { spent, left } = clock.moves[i];
      const { loss, isBest, forced, obvious } = stats[i];
      const later = low !== undefined && low > i;
      const errors = mine.filter((j) => j > i && before(j) < clock.low && stats[j].loss >= 10).slice(0, 3);
      const why = [
        long.includes(i) && (flagged || (later && (errors.length || forced || (isBest && obvious)))) && 'a long think before later time trouble',
        long.includes(i) && loss >= 20 && 'a long think that still ended in a serious error',
        before(i) < clock.low && loss >= 10 && 'an error made in time trouble',
        before(i) >= clock.base / 4 && spent <= Math.max(2, clock.base / 150) && loss >= 20 && 'a serious error played almost at once with plenty of time left',
      ].filter(Boolean);
      if (!why.length) continue;
      out.push({ ply: i + 1, text: [
        `ply ${i + 1}: ${name(i)} by ${SIDE[c]} in the ${where(i)}: ${why.join('; ')}`,
        `  ${secs(spent)} spent (${Math.round((100 * spent) / clock.base)}% of the starting time), ${clockTime(before(i))} before it, ${clockTime(left)} after it, opponent ${clockTime(i ? clock.moves[i - 1].left : clock.base)}`,
        `  The move: ${isBest ? 'the best move' : loss >= 20 ? 'a serious error' : loss >= 10 ? 'a mistake' : loss >= 5 ? 'slightly inaccurate' : 'a good move'} (${fmt(evals[i][0].score)} -> ${fmt(evals[i + 1][0].score)})${forced ? ', the only legal move' : isBest && obvious ? moves[i - 1]?.captured && moves[i - 1].to === moves[i].to ? ', an obvious recapture' : ', an easy choice among very few legal moves' : ', not known to be easy'}`,
        later && `  Later: ${SIDE[c]} was in time trouble (under ${clockTime(clock.low)}) from ${name(low)} in the ${where(low)}, lowest clock ${clockTime(Math.min(...mine.map((j) => clock.moves[j].left)))}${errors.length ? `, with errors there: ${errors.map((j) => `${name(j)} (${fmt(evals[j][0].score)} -> ${fmt(evals[j + 1][0].score)})`).join(', ')}` : ', without errors there'}`,
        flagged && `  ${SIDE[c]} lost on time.`,
        `  Note so far: ${comments[i + 1].says.map((s) => s.t).join(' ')}`,
      ].filter(Boolean).join('\n') });
    }
  }
  return out.sort((a, b) => a.ply - b.ply);
}

/** Claude's remarks about time: [{ ply, say }], often none. */
export async function clockRemarks(clock, game, evals, stats, comments, { model, effort }) {
  const moments = clockMoments(clock, game, evals, stats, comments);
  if (!moments.length) return [];
  const out = [];
  await ask({
    system: REMARKS, model, effort,
    prompt: `Each side started with ${clockTime(clock.base)}${clock.inc ? ` and gained ${clock.inc}s per move` : ''}. ${ending(game)}\n\n${moments.map((m) => m.text).join('\n\n')}`,
    onLine: (l) => {
      const raw = parseLine(l);
      if (!moments.some((m) => m.ply === raw?.ply) || out.length >= 4 || out.some((r) => r.ply === raw.ply)) return;
      const say = sentence({ t: raw.t }, raw.ply, game.fens);
      if (say) out.push({ ply: raw.ply, say });
    },
  });
  return out;
}

/** One move's clock in a few words, for the facts about that move. */
export function moveClock(clock, i) {
  const m = clock.moves[i];
  const foe = i ? clock.moves[i - 1].left : clock.base;
  return `${secs(m.spent)} spent, ${clockTime(m.left)} left, opponent ${clockTime(foe)}${m.left < clock.low ? ' (in time trouble)' : ''}`;
}
