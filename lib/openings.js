// The names of the openings, and remarks on moves that go against an opening's ideas. Both written by Claude.
import { fmt } from './engine.js';
import { ask } from './ai.js';
import { play, parseLine, sentence } from './visual.js';

const NAMED = 14; // the last ply that can be a book move
const REMARKED = 24;
const num = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'}`;
const listed = (moves) => moves.map((m, i) => `${i + 1}:${num(i + 1)}${m.san}`).join(' ');

const NAMES = `You name chess openings. You get the first moves of a game as ply:move, and often the name the site files the game under.

For every ply, give the established name of the opening on the board after that move, by its usual English name as in an opening encyclopedia: "King's Pawn Game" after 1.e4, "Sicilian Defense" after 1.e4 c5, "Sicilian Defense: Najdorf Variation" once that is reached. Use the most specific name that is certain and that the moves played so far have reached; never give a name that depends on later moves. Transpositions count. The site's name describes the last known position, so names lead up to it. While a move adds no new name, repeat the one before. Before giving a name, check that every move that defines it is already on the board, by both sides: the East Indian needs ...g6, the Catalan needs c4 and g3 against ...d5 and ...e6. When only part of it is there, or you are unsure of a variation, give the broader name that is certain. Never invent a name.

Answer with one JSON object per line and nothing else, one for every ply:
{"ply":2,"name":"Sicilian Defense"}`;

/** The opening's name after each early ply: names[ply]. */
export async function nameOpenings({ headers: h, moves }, { model, effort }) {
  const early = moves.slice(0, NAMED);
  const filed = h.Opening ?? decodeURIComponent(h.ECOUrl?.split('/').pop() ?? '').replaceAll('-', ' ');
  const names = [];
  await ask({
    system: NAMES, model, effort,
    prompt: `Moves: ${listed(early)}${filed ? `\nThe site files the game under: ${filed}` : ''}`,
    onLine: (l) => {
      const raw = parseLine(l);
      if (early[raw?.ply - 1] && typeof raw.name === 'string' && raw.name.trim()) names[raw.ply] = raw.name.trim().slice(0, 90);
    },
  });
  if (!names.length) throw new Error('no names');
  return names;
}

const REMARKS = `You add remarks about opening principles to the notes of a chess review. You get the opening, and the early moves that were not the best, with Stockfish's better lines and the note each move already has. These facts are the truth.

Write a remark only where the move goes against how this opening is normally played, and knowing that would have helped: a piece on the wrong square for this structure, a typical pawn break missed or played at the wrong time, castling or development in the wrong order for this line. Always name the opening and its usual idea, for example "In the Sicilian, Black's queenside knight usually belongs on c6, where it presses d4, so Nd7 is too passive." Skip advice that would hold in any opening, such as developing first, castling early or not moving the queen too soon: the remark must be about what is particular to this one. Skip a move whose problem is simply a tactic or a lost piece, a move that is just another normal choice, and a move whose note already explains it with the opening's name. When the note only says that the piece is passive or misplaced, do add what this opening normally does instead. Only claim what is well established for this opening, and only recommend a move that begins one of the better lines given. Choose the one or two moves where this teaches the most. None at all is a good answer, and the usual one when the opening is only a loose set-up without a plan of its own.

Each remark is one plain sentence, at most 32 words. Say White and Black, no evaluations, no mention of the engine.

Answer with one JSON object per line and nothing else, or with {} when there is nothing to add:
{"ply":10,"t":"...","line":["Nc6","O-O"],"arrows":["c6d4"]}
- line: legal SAN moves from the position before the move, starting with the recommended move, up to 5 half-moves. arrows: up to 2 from-to pairs that show the idea.`;

/** Claude's remarks about the opening: [{ ply, say }], often none. */
export async function openingRemarks({ fens, moves }, evals, stats, comments, names, { model, effort }) {
  const picked = stats.slice(0, REMARKED).filter((m) => !m.isBest && !m.forced && m.loss >= 3 && comments[m.ply].label !== 'book');
  if (!picked.length) return [];
  const facts = picked.map((m) => [
    `ply ${m.ply}: ${num(m.ply)}${moves[m.ply - 1].san} by ${m.ply % 2 ? 'White' : 'Black'} (${comments[m.ply].label}, ${fmt(evals[m.ply - 1][0].score)} -> ${fmt(evals[m.ply][0].score)}). Opening: ${names[m.ply] ?? names.at(-1)}`,
    `  Better lines: ${evals[m.ply - 1].map((e) => `${fmt(e.score)} ${e.san.slice(0, 6).join(' ')}`).join(' / ')}`,
    `  Note so far: ${comments[m.ply].says.map((s) => s.t).join(' ')}`,
  ].join('\n'));
  const out = [];
  await ask({
    system: REMARKS, model, effort,
    prompt: `The game's opening moves: ${listed(moves.slice(0, REMARKED))}\n\n${facts.join('\n\n')}`,
    onLine: (l) => {
      const raw = parseLine(l);
      const m = picked.find((x) => x.ply === raw?.ply);
      if (!m || out.length >= 2 || out.some((r) => r.ply === m.ply)) return;
      // The recommendation has to be one of Stockfish's moves.
      const first = play(fens[m.ply - 1], raw.line)[0]?.san;
      if (!evals[m.ply - 1].some((e) => e.san[0] === first)) return;
      const say = sentence(raw, m.ply - 1, fens);
      if (say) out.push({ ply: m.ply, say });
    },
  });
  return out;
}
