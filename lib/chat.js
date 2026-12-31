import { analyse, fmt } from './engine.js';
import { describe } from './facts.js';
import { ask } from './ai.js';
import { clockFacts, ending, moveClock } from './clock.js';
import { evidence } from './elo.js';
import { num } from './review.js';
import { parseLine, play, sentence } from './visual.js';

const MODEL = process.env.CHAT_MODEL ?? 'sonnet';
const EFFORT = process.env.CHAT_EFFORT ?? 'medium';

const SYSTEM = `You are a strong, clear chess coach answering questions about a game. Your answer appears next to a board that draws the moves you name.

Game positions are numbered: position 0 is the start, position N is the board after ply N. "Current position" is what the user is looking at.

Use the analyse tool to check any move or line the user asks about, and any claim you are not certain of, before answering. Its results are the truth. Evaluations are from White's side: + favours White, - favours Black.

Answer only with JSON objects, one per line, one per sentence, with no other text and no code fences, also before tool calls:
{"t":"...","at":24,"line":["Nxe5","Nxe5","Qh5+"],"arrows":["f3e5"],"squares":["e5"]}
- t: one plain sentence, at most 30 words, answering directly and naming the concrete reason: which piece, which square, what is won or lost. Do not mention JSON, position numbers, the tool or the engine. Say White and Black.
- at: the game position the line starts in.
- line: legal SAN moves from that position that show the point, up to 10 half-moves, starting with the side to move there. If the user has moved pieces away from the game, begin with those moves. Every variation mentioned in t must be in line. [] when none is needed.
- arrows: up to 8 extra from-to pairs for ideas not in line. squares: up to 8 key squares.

You control the board. The first sentence with a line, arrows or squares is carried out on it at once: the pieces move along line and stay there, then the arrows and squares are drawn. So when the user asks you to play, move, take back, set up, go to, show, draw, point at or highlight something, do exactly that in the first sentence:
- To play moves, put them in line. If the user has already moved pieces away from the game, start line with those moves so the board carries on from there. To take moves back, leave them out.
- To go to a moment of the game, set at to it, with line [].
- To draw arrows or mark squares, use arrows and squares with exactly the ones asked for, and do not add others.
- To explain an opening, use four or five sentences, each with its own line, arrows or squares, starting from the current position: first the idea behind the moves that make this opening, then White's main plan, Black's main plan, and the typical continuation. Say only what is well established for it.
- To explain the playing strength estimates, use three to five sentences: first what level the play of both sides points to and why, then for each player the one or two moves that say most about their level, good or bad, and what sets the two apart. Go by the evidence given and the moves, quote its numbers only when they help, and never invent a reason. Give each move its own sentence, with at just before that move, and line starting with the move that was played, or with the better move when that is what the sentence is about. Say that it is a rough estimate from one game.
- To show a plan, draw its moves as arrows, and use line when the opponent's replies matter.
Pieces only make legal moves. If a requested move is not legal, say why and leave the board as it is. When the request is only to do something on the board, one short sentence is enough.

When clock times are given, use them for questions about time, and mention them when they explain an error, such as one made in time trouble or played almost at once.

Use one to four sentences, except for an opening or the playing strength. Only discuss chess and this game.`;

export const TOOL = {
  name: 'analyse',
  description: 'Evaluates a position of the game, optionally after more moves, and returns the best lines with evaluations and board facts.',
  inputSchema: {
    type: 'object',
    properties: {
      at: { type: 'integer', description: 'Game position number to start from' },
      moves: { type: 'array', items: { type: 'string' }, description: 'SAN moves to play from there first' },
    },
    required: ['at'],
  },
};

export async function runTool(review, { at, moves = [] }) {
  const fen = review.game.fens[at];
  if (!fen) return `There is no position ${at}.`;
  const played = play(fen, moves);
  if (played.length < moves.length) return `${moves[played.length]} is not a legal move after ${played.map((m) => m.san).join(' ') || `position ${at}`}.`;
  const end = played.at(-1)?.fen ?? fen;
  const lines = await analyse(end, { multipv: 3, movetime: 700, urgent: true });
  return `${end}\n${describe(end)}\nBest lines:\n${lines.map((l) => `${fmt(l.score)} ${l.san.join(' ')}`).join('\n')}`;
}

export async function chat(review, { question, at, moves, about }, mcpUrl, onSentence, signal) {
  const { fens, moves: game, headers: h } = review.game;
  const explored = play(fens[at], moves);
  const comment = explored.length ? review.sideAt(at, explored.map((m) => m.san))?.note : review.comments[at];
  if (about === 'strength' && review.elo && !review.basis) await review.measure(); // estimated before the evidence was kept
  const list = game.map((m, i) => `${i + 1}:${num(i + 1)}${m.san}${review.evals[i + 1] ? ` (${fmt(review.evals[i + 1][0].score)})` : ''}${review.clock ? ` [${moveClock(review.clock, i).split(', opponent')[0]}]` : ''}`).join(' ');
  const here = await runTool(review, { at, moves: explored.map((m) => m.san) });
  const past = review.chat.slice(-6).map((c) => `User: ${c.question}\nYou: ${c.says.map((s) => s.t + (s.line.length ? ` [${s.line.map((m) => m.san).join(' ')}]` : '')).join(' ')}`).join('\n');

  const prompt = [
    `Game: ${h.White} (White) - ${h.Black} (Black). ${ending(review.game)}`,
    `Moves as position:move (evaluation): ${list}`,
    review.clock && review.evals.filter(Boolean).length === fens.length && clockFacts(review.clock, review.game, review.evals, review.stats()),
    review.elo && review.basis && evidence(review.elo, review.basis, game),
    past && `Conversation so far:\n${past}`,
    `Current position: ${at}${at ? `, after ${num(at)}${game[at - 1].san}` : ''}${explored.length ? `, then the user tried ${explored.map((m) => m.san).join(' ')}` : ''}\n${here}`,
    comment && `The note shown for this move (${comment.label}): ${comment.says.map((s) => s.t).join(' ')}`,
    `Question: ${question}`,
  ].filter(Boolean).join('\n\n');

  const says = [];
  await ask({
    system: SYSTEM, model: MODEL, effort: EFFORT, prompt, signal,
    mcp: { servers: { board: { type: 'http', url: mcpUrl } }, allow: ['mcp__board__analyse'] },
    tool: { ...TOOL, run: (args) => runTool(review, args) }, names: [h.White, h.Black],
    onLine: (l) => {
      const raw = parseLine(l);
      const s = sentence(raw, Number.isInteger(raw?.at) ? raw.at : at, fens);
      if (s) { says.push(s); onSentence(s); }
    },
  });
  if (!says.length) throw new Error('No answer came back. Try again.');
  review.chat.push({ question, says });
  review.save();
}
