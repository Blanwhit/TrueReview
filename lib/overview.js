// The game at a glance: a short summary written by Claude.
import { Chess } from 'chess.js';
import { fmt, winPct } from './engine.js';
import { ask } from './ai.js';
import { parseLine, play } from './visual.js';
import { clockFacts, ending, phase } from './clock.js';

const VALUE = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const NAME = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen' };
const SIDE = { w: 'White', b: 'Black' };

const SUMMARY = `You summarize a finished chess game. The evaluations and lines come from Stockfish and are the truth; + favours White, - favours Black.

Write one or two plain sentences, at most 40 words in all, on how the game went and what decided it. Say White and Black. Stay general: no move notation, no square names, no evaluations, no ratings, no praise or advice. Say what kind of thing happened, in which phase, and how big it was, for example "Black misplayed the opening.", "White blundered a rook in a drawn endgame.", "The game was back and forth until White allowed mate in one.", "Black fell for a four-move tactic in the opening and never recovered.", "White spent too long in the middlegame and blundered a winning endgame in time trouble." Tell it in the order it happened, following the course of the game given below, so that it is clear at every point who was better. Only state what the facts support: call a position drawn or level only if its evaluation was near 0, name a lost piece only if the facts say it was lost, and respect how the game actually ended, including a win on time or a resignation in a level position.

When clock facts are given, weigh them too. Mention time only if it helped decide the game: errors made in time trouble, a loss on time, so much time spent in one phase that too little was left for the next, or decisive errors played almost at once with plenty of time left. Say a player was in time trouble only if the clock facts say so. If time did not matter, leave it out.

The reader can click each part of the summary to see the move it is about. So answer with the summary cut into parts, one JSON object per line and nothing else; read one after another, the parts must form the finished sentences:
{"t":"Black misplayed the opening,","ply":12}
{"t":"but White blundered a rook in the middlegame","ply":27}
{"t":"and never recovered."}
- Start a new part for each event that has its own move, so a sentence with two events has two parts. One to five parts in all.
- ply: the number of the move where exactly that happens, played by the side the words name: the blunder itself, not the reply that punishes it; the move that missed the chance; the first move in time trouble; the last move for how the game ended. For a stretch of play, take its most telling move. Leave ply out only when no single move fits.`;

const material = (fen) => new Chess(fen).board().flat().filter(Boolean).reduce((n, p) => n + (p.color === 'w' ? 1 : -1) * VALUE[p.type], 0);

/** What a line costs `color`: pieces captured by each side and the net material. */
function cost(fen, sans, color) {
  const c = new Chess(fen);
  const lost = [], won = [];
  for (const m of play(fen, sans)) {
    const mv = c.move(m.san);
    if (mv.captured) (mv.color === color ? won : lost).push(NAME[mv.captured]);
  }
  const net = (color === 'w' ? 1 : -1) * (material(c.fen()) - material(fen));
  return `${SIDE[color]} loses ${lost.join(', ') || 'nothing'} and takes ${won.join(', ') || 'nothing'}, net ${net > 0 ? '+' : ''}${net}${c.isCheckmate() ? ', ending in checkmate' : ''}`;
}

/** Who stood better, and how clearly. */
function verdict(score) {
  const w = winPct(score);
  const side = w >= 50 ? 'White' : 'Black', edge = Math.abs(w - 50);
  return edge < 8 ? 'level' : `${side} ${edge < 20 ? 'slightly better' : edge < 35 ? 'clearly better' : 'winning'}`;
}

/** The stretches of the game by who stood better: "moves 1-14 level, 15-22 White winning, ...". Blips of under 3 half-moves are left out. */
function course(evals) {
  const runs = [];
  evals.slice(1).forEach((e, i) => {
    const v = verdict(e[0].score);
    if (runs.at(-1)?.v === v) runs.at(-1).to = i + 1; else runs.push({ v, from: i + 1, to: i + 1 });
  });
  const out = [];
  runs.forEach((r, i) => {
    if (r.to - r.from < 2 && i < runs.length - 1 && out.length) return;
    if (out.at(-1)?.v === r.v) out.at(-1).to = r.to; else out.push({ ...r });
  });
  const move = (ply) => Math.ceil(ply / 2);
  return out.map((r) => `${move(r.from) === move(r.to) ? move(r.from) : `${move(r.from)}-${move(r.to)}`} ${r.v}`).join(', ');
}

const num = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'}`;

/** The summary in parts, each with the ply it is about where there is one: [{ t, ply }]. */
export async function summarize(game, evals, stats, clock, { model, effort }) {
  const { headers: h, fens, moves } = game;
  const turning = stats.filter((m) => m.loss >= 10).sort((a, b) => b.loss - a.loss).slice(0, 8).sort((a, b) => a.ply - b.ply);
  const moments = turning.map((m) => {
    const mv = moves[m.ply - 1];
    const before = evals[m.ply - 1][0], after = evals[m.ply][0];
    return [
      `ply ${m.ply}: ${num(m.ply)}${mv.san} by ${SIDE[mv.color]} in the ${phase(m.ply, mv.before)}: ${fmt(before.score)} -> ${fmt(after.score)}`,
      `  should have played: ${before.san.slice(0, 8).join(' ')}`,
      after.san.length ? `  punished by: ${after.san.slice(0, 8).join(' ')} (${cost(fens[m.ply], after.san.slice(0, 8), mv.color)})` : '',
      moves[m.ply] ? `  reply in the game: ${moves[m.ply].san} (${fmt(evals[m.ply + 1][0].score)})` : '',
    ].filter(Boolean).join('\n');
  });
  const prompt = [
    `${ending(game)} Time control ${h.TimeControl ?? 'unknown'}.`,
    `Moves as ply:move (evaluation after it): ${moves.map((m, i) => `${i + 1}:${num(i + 1)}${m.san} (${fmt(evals[i + 1][0].score)})`).join(' ')}`,
    `The game ended in the ${phase(moves.length, fens.at(-1))} at ${fmt(evals.at(-1)[0].score)}.`,
    `Course of the game, by move number: ${course(evals)}.`,
    moments.length ? `Biggest swings:\n${moments.join('\n')}` : 'No big swings.',
    clock ? clockFacts(clock, game, evals, stats) : 'Clock times are not known, so do not mention time.',
  ].join('\n\n');

  const parts = [];
  await ask({
    system: SUMMARY, model, effort, prompt,
    onLine: (l) => {
      const raw = parseLine(l);
      const t = typeof raw?.t === 'string' ? raw.t.trim() : '';
      if (t) parts.push({ t, ...(Number.isInteger(raw.ply) && moves[raw.ply - 1] ? { ply: raw.ply } : {}) });
    },
  });
  if (!parts.length) throw new Error('This game could not be summarized. Try again.');
  return parts;
}
