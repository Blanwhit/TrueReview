import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { analyse, fmt, winPct } from './engine.js';
import { describe, passTurn, sacrifice } from './facts.js';
import { accuracy } from './accuracy.js';
import { ask } from './ai.js';
import { clockRemarks, ending, readClock } from './clock.js';
import { difficulty } from './complexity.js';
import { estimateElo, gameRecord } from './elo.js';
import { compare } from './evidence.js';
import { nameOpenings, openingRemarks } from './openings.js';
import { summarize } from './overview.js';
import { parseLine, sentence } from './visual.js';

const MODEL = process.env.REVIEW_MODEL ?? 'sonnet';
const EFFORT = process.env.REVIEW_EFFORT ?? 'low';
const CHUNK = 8;
const PARALLEL = 6;
const ELO_VERSION = 7; // raise it to have saved games estimated again
const SUMMARY_VERSION = 5; // raise it to have saved games summarized again
const DIR = path.join(import.meta.dirname, '..', 'data');

const SYSTEM = `You are a strong, clear chess coach annotating a game for a club player. For every move you are given, explain why it is good or bad and why the evaluation is what it is.

You get facts for each move: the pieces, computed features, and Stockfish lines. These are the truth. Never contradict them, and never claim a threat, capture, pin or mate that they or the piece placement do not support. Evaluations are from White's side: + favours White, - favours Black.

Output one JSON object per line, one line per move, in order, with no other text and no code fences:
{"ply":12,"label":"mistake","says":[{"t":"...","from":"after","line":["Nxe5","Nxe5","Qh5+"],"arrows":["f3e5"],"squares":["e5"]}],"eval":"..."}

label: pick one of the labels offered for that move. When brilliant, great, miss or book is offered, use it only if it truly fits: brilliant = a real sacrifice that works; great = the one move that holds or wins and is hard to find, not a plain recapture, a retreat of an attacked piece or taking a free piece; miss = failed to punish the opponent's error; book = a named, established opening move; stop using it as soon as the game leaves well-known theory.

says: one to three sentences, each its own object. The first is about the move that was played: its concrete point or its concrete flaw. If the move was an inaccuracy or worse, a later sentence shows the better move and what it achieves. For a sacrifice, show what happens if it is accepted. A routine move needs only one sentence.
- t: one plain sentence, at most 28 words. Name pieces, squares and consequences: "Bg5 pins the knight on f6 to the queen, so Black can't easily defend d5." Give the cause, not a verdict: never write just "develops a piece", "improves the position" or "is the engine's choice". Do not mention the engine, Stockfish, centipawns or the facts you were given. Address nobody; say White and Black. Use normal move notation such as Nxe5.
- from: the position the line starts in. "after" = after the played move. "before" = before it, for showing an alternative.
- line: legal moves in SAN that show the point on the board, up to 7 half-moves, alternating sides, starting with the side to move in the "from" position ("after": the opponent moves first; "before": the player who made this move). Prefer the given lines and stop once the point is made. Every variation mentioned in t must be in line. Use [] when no moves are needed.
- arrows: up to 3 extra from-to pairs for ideas that are not in line, such as an attack, a pin or a plan ("g5d8"). squares: up to 3 key squares, such as a weak square or a target.

eval: at most 16 words on why the position after the move stands as it does, naming the imbalance: "White is a clean pawn up and Black's king is stuck in the centre."`;

const BASE = [[1, 'best'], [2.5, 'excellent'], [5, 'good'], [10, 'inaccuracy'], [20, 'mistake'], [Infinity, 'blunder']];

/** Labels the numbers allow for a move. Claude picks among them. */
function labels(m, prev) {
  if (m.forced) return ['forced'];
  const base = m.isBest ? 'best' : BASE.find(([max]) => m.loss < max)[1];
  const out = [base === 'best' && !m.isBest ? 'excellent' : base];
  if (m.sac && m.loss < 2 && m.winAfter > 45 && (m.second ?? 0) < 97) out.unshift('brilliant');
  if (m.isBest && !m.obvious && m.second !== null && m.winAfter - m.second >= 10) out.unshift('great');
  if (m.loss >= 8 && prev && prev.loss >= 10) out.unshift('miss');
  if (m.ply <= 14 && m.loss < 4) out.unshift('book');
  return out;
}

export function loadGame(pgn) {
  const c = new Chess();
  c.loadPgn(pgn);
  const moves = c.history({ verbose: true });
  return {
    headers: c.getHeaders(),
    fens: [moves[0]?.before ?? c.fen(), ...moves.map((m) => m.after)],
    moves,
  };
}

export const num = (ply) => `${Math.ceil(ply / 2)}${ply % 2 ? '.' : '...'}`;

const known = new Map();
/** Stockfish's view of a position away from the game. The page and the grader share it, so that they agree. */
export function evaluate(fen) {
  if (!known.has(fen)) {
    if (known.size > 500) known.clear();
    const e = analyse(fen, { multipv: 3, movetime: 600, urgent: true });
    e.catch(() => known.delete(fen));
    known.set(fen, e);
  }
  return known.get(fen);
}

/** What the page needs of an evaluation: the best lines, best first. */
export const linesOf = (e) => e.map((p) => ({ score: p.score, san: p.san }));

/** Whether a saved game is this one, though its record may differ, such as by its clock times. */
const sameMoves = (pgn, game) => loadGame(pgn).moves.map((m) => m.san).join(' ') === game.moves.map((m) => m.san).join(' ');

/** Whether a saved game has no clock times. */
export function lacksClock(id) {
  try { return !JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8')).pgn.includes('%clk'); } catch { return false; }
}

/** One running or finished review. Pages subscribe and receive everything so far, then live updates. */
class Review {
  constructor(id, pgn) {
    this.id = id;
    this.pgn = pgn;
    this.game = loadGame(pgn);
    this.clock = readClock(this.game, pgn);
    this.evals = [];
    this.comments = [];
    this.chat = [];
    this.sides = []; // moves the user tried: { at, moves, note }, where moves lead there from game position at
    this.grading = new Map();
    this.listeners = new Set();
    this.fixed = []; // per move, what never changes and is slow to work out
    this.file = path.join(DIR, `${id}.json`);
    try {
      const saved = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      if (saved.pgn === pgn || sameMoves(saved.pgn, this.game)) Object.assign(this, { evals: saved.evals, comments: saved.comments, chat: saved.chat ?? [], sides: saved.sides ?? [], summary: saved.summary ?? saved.overview?.summary, summaryVersion: saved.summaryVersion, timed: saved.timed, opened: saved.opened, openings: saved.openings, ...(saved.eloVersion === ELO_VERSION && { elo: saved.elo, basis: saved.basis }) });
    } catch {}
  }
  save() {
    if (!this.id) return;
    fs.mkdirSync(DIR, { recursive: true });
    fs.writeFileSync(this.file, JSON.stringify({ pgn: this.pgn, evals: this.evals, comments: this.comments, chat: this.chat, sides: this.sides, summary: this.summary, summaryVersion: this.summaryVersion, timed: this.timed, opened: this.opened, openings: this.openings, elo: this.elo, basis: this.basis, eloVersion: ELO_VERSION }));
  }
  emit(e) { for (const l of this.listeners) l(e); }
  subscribe(fn) {
    fn({ type: 'game', fens: this.game.fens, moves: this.game.moves.map((m) => ({ san: m.san, from: m.from, to: m.to, color: m.color })) });
    if (this.clock) fn({ type: 'clock', ...this.clock });
    if (this.openings) fn({ type: 'openings', names: this.openings });
    this.evals.forEach((e, at) => e && fn({ type: 'eval', at, lines: linesOf(e) }));
    this.comments.forEach((c) => c && fn({ type: 'comment', ...c }));
    fn({ type: 'chat', chat: this.chat });
    if (this.sides.length) fn({ type: 'sides', sides: this.sides });
    if (this.accuracy) fn({ type: 'accuracy', ...this.accuracy });
    if (this.summary) fn({ type: 'summary', parts: typeof this.summary === 'string' ? [{ t: this.summary }] : this.summary });
    if (this.elo) fn({ type: 'elo', ratings: this.elo });
    this.listeners.add(fn);
    if (!this.running) this.run();
    return () => this.listeners.delete(fn);
  }

  async run() {
    this.running = true;
    try {
      this.waiting = this.game.fens.map((_, i) => {
        const w = {};
        w.done = new Promise((ok, no) => { w.ok = ok; w.no = no; });
        w.done.catch(() => {});
        if (this.evals[i]) w.ok();
        return w;
      });
      const parts = await Promise.allSettled([this.engine(), this.annotate().then(() => Promise.all([this.rate(), this.remark()])), this.summarize(), this.nameOpening()]);
      const failed = parts.find((p) => p.status === 'rejected');
      if (failed) throw failed.reason;
      this.emit({ type: 'done' });
    } catch (e) {
      this.emit({ type: 'error', message: e.message });
    } finally {
      this.running = false;
    }
  }

  async engine() {
    const { fens } = this.game;
    if (fens.every((_, i) => this.evals[i])) return;
    await Promise.all(fens.map(async (fen, at) => {
      if (this.evals[at]) return;
      try {
        const e = await analyse(fen, { multipv: 3, movetime: 800 });
        this.evals[at] = e;
        this.emit({ type: 'eval', at, lines: linesOf(e) });
        this.waiting[at].ok();
      } catch (e) { this.waiting[at].no(e); throw e; }
    }));
    this.save();
  }

  /** Accuracy as soon as every position is evaluated, then Claude's summary. */
  async summarize() {
    if (!this.game.moves.length) return;
    await Promise.all(this.waiting.map((w) => w.done));
    const stats = this.stats();
    this.accuracy = accuracy(stats.map((m, i) => ({ color: this.game.moves[i].color, loss: m.loss })));
    this.emit({ type: 'accuracy', ...this.accuracy });
    if (this.summary && this.summaryVersion === SUMMARY_VERSION) return;
    try {
      this.summary = await summarize(this.game, this.evals, stats, this.clock, { model: MODEL, effort: EFFORT });
    } catch (e) {
      if (this.summary) return; // the earlier summary is still good
      throw e;
    }
    this.summaryVersion = SUMMARY_VERSION;
    this.emit({ type: 'summary', parts: this.summary });
    this.save();
  }

  /** Remarks about time, added to the notes of the few moves where it mattered. */
  async remark() {
    await this.remarkOn('timed', () => this.clock && clockRemarks(this.clock, this.game, this.evals, this.stats(), this.comments, { model: MODEL, effort: EFFORT }));
    await this.nameOpening();
    await this.remarkOn('opened', () => this.openings && openingRemarks(this.game, this.evals, this.stats(), this.comments, this.openings, { model: MODEL, effort: EFFORT }));
  }

  /** The name of the opening after each early move. It needs only the moves, so it doesn't wait for anything. */
  nameOpening() {
    return this.naming ??= (async () => {
      if (this.openings || !this.game.moves.length || this.game.fens[0] !== new Chess().fen()) return;
      this.openings = await nameOpenings(this.game, { model: MODEL, effort: EFFORT });
      this.emit({ type: 'openings', names: this.openings });
      this.save();
    })().catch((e) => { this.naming = undefined; console.error('No opening names:', e.message); }); // tried again when the game is next opened
  }

  /** Adds one kind of remark to the notes, once per game. */
  async remarkOn(done, write) {
    const { moves } = this.game;
    if (this[done] || moves.some((_, i) => !this.comments[i + 1])) return;
    try {
      const remarks = await write();
      if (!remarks) return;
      for (const { ply, say } of remarks) {
        this.comments[ply].says.push(say);
        this.emit({ type: 'comment', ...this.comments[ply] });
      }
      this[done] = true;
      this.save();
    } catch (e) { console.error(`No remarks (${done}):`, e.message); } // tried again when the game is next opened
  }

  /** Elo estimates, once every move has its note. */
  async rate() {
    const { moves } = this.game;
    if (this.elo || !moves.length || moves.some((_, i) => !this.comments[i + 1])) return;
    const record = await this.measure();
    const by = await estimateElo(record, this.basis.level);
    this.elo = by.ratings;
    this.basis.measured = by.measured;
    this.emit({ type: 'elo', ratings: this.elo });
    this.save();
  }

  /** The game as the Elo estimate sees it, measured the same quick way as the games of known rating it is compared with. */
  async measure() {
    const { fens, moves } = this.game;
    const quick = new Review(null, this.pgn);
    quick.evals = await Promise.all(fens.map((fen) => analyse(fen, { multipv: 3, movetime: 60 })));
    const stats = quick.stats();
    const hard = stats.map((m, i) => ({ color: moves[i].color, ...difficulty(m, moves[i], quick.evals[i], quick.evals[i + 1]) }));
    const record = gameRecord(this.game, this.pgn, this.comments, stats, hard);
    this.basis = { kinds: hard.map((h) => h.kind), ...compare(record) }; // kept to explain the estimate
    return record;
  }

  /** The side line move that these moves lead to, if the user has tried it. */
  sideAt(at, sans) { return this.sides.find((s) => s.at === at && s.moves.join(' ') === sans.join(' ')); }

  /** Grades the moves of a side line like those of the game. say gets { moves, note } for each. */
  async side(at, sans, say) {
    const { headers, fens, moves } = this.game;
    const c = new Chess(fens[at]);
    const tried = sans.map((san) => c.move(san));
    const spots = tried.map((_, i) => {
      const path = tried.slice(0, i + 1).map((m) => m.san);
      let spot = this.sideAt(at, path);
      if (!spot) this.sides.push(spot = { at, moves: path });
      return spot;
    });
    this.save();
    const todo = spots.filter((s) => !s.note && !this.grading.has(s));
    if (todo.length) {
      const b = new Review(null, this.pgn);
      b.branch = at;
      b.game = { headers, fens: [...fens.slice(0, at + 1), ...tried.map((m) => m.after)], moves: [...moves.slice(0, at), ...tried] };
      b.evals = this.evals.slice(0, at + 1);
      b.fixed = this.fixed.slice(0, at);
      b.comments = b.game.fens.map((_, i) => i <= at || !todo.includes(spots[i - at - 1])); // only the others are still to do
      b.waiting = b.game.fens.map((fen, i) => {
        const done = b.evals[i] || i < at ? Promise.resolve() : evaluate(fen).then((e) => { b.evals[i] = e; });
        done.catch(() => {});
        return { done };
      });
      b.listeners.add(({ type, ply, ...note }) => {
        const spot = spots[ply - at - 1];
        spot.note = { ...note, score: b.evals[ply][0].score };
        this.save();
        say(spot);
      });
      const job = b.annotate().finally(() => todo.forEach((s) => this.grading.delete(s)));
      job.catch(() => {});
      for (const s of todo) this.grading.set(s, job);
    }
    await Promise.all(spots.map(async (s) => {
      if (!s.note) await this.grading.get(s);
      if (s.note && !todo.includes(s)) say(s);
    }));
  }

  /** Forgets a side line from this move on. */
  dropSide(at, sans) {
    this.sides = this.sides.filter((s) => s.at !== at || sans.some((san, i) => s.moves[i] !== san));
    this.save();
  }

  /** Numbers for the moves whose positions are evaluated so far, from the mover's side. */
  stats() {
    const { moves } = this.game;
    const out = [];
    moves.forEach((mv, i) => {
      if (!this.evals[i] || !this.evals[i + 1]) return;
      const mine = (score) => (mv.color === 'w' ? winPct(score) : 100 - winPct(score));
      const before = this.evals[i], after = this.evals[i + 1];
      const uci = mv.from + mv.to + (mv.promotion ?? '');
      const isBest = before[0].uci[0] === uci;
      const winAfter = mine(after[0].score);
      const { replies, sac } = this.fixed[i] ??= { replies: new Chess(mv.before).moves().length, sac: sacrifice(mv, mv.after) };
      const m = {
        ply: i + 1, isBest, winAfter,
        loss: isBest ? 0 : Math.max(0, mine(before[0].score) - winAfter),
        second: before[1] ? mine(before[1].score) : null,
        forced: replies === 1,
        // Recaptures and escapes from check with few choices are never "great".
        obvious: replies <= 3 || (mv.captured && moves[i - 1]?.captured && moves[i - 1].to === mv.to),
        sac,
      };
      m.labels = labels(m, out[i - 1]);
      out[i] = m;
    });
    return out;
  }

  async factsFor(m) {
    const { fens, moves } = this.game;
    const i = m.ply - 1;
    const mv = moves[i];
    const before = this.evals[i], after = this.evals[i + 1];
    const show = (p, n) => `${fmt(p.score)} ${p.san.slice(0, n).join(' ')}`;
    const passed = passTurn(mv.after);
    const [idea, accepted] = await Promise.all([
      passed && analyse(passed, { movetime: 200, urgent: true }).catch(() => null),
      m.sac && analyse(m.sac.fen, { movetime: 500, urgent: true }),
    ]);
    return [
      `ply ${m.ply}: ${num(m.ply)}${mv.san} by ${mv.color === 'w' ? 'White' : 'Black'} | eval ${fmt(before[0].score)} -> ${fmt(after[0].score)} | labels: ${m.labels.join(', ')}`,
      `  Position after: ${describe(fens[i + 1])}`,
      m.isBest
        ? `  From before: the played move was the top choice. Next best: ${before[1] ? show(before[1], 5) : 'none'}`
        : `  From before, better: ${before.slice(0, 2).filter((p) => p.uci[0] !== mv.from + mv.to + (mv.promotion ?? '')).map((p) => show(p, 8)).join(' / ')}`,
      after[0].san.length && `  From after, best play: ${show(after[0], 8)}`,
      idea?.[0]?.san.length && `  If the opponent passed, the mover would continue: ${show(idea[0], 5)}`,
      m.sac && `  Offers the ${m.sac.name} on ${m.sac.square}. If accepted: ${m.sac.capture} then ${show(accepted[0], 7)}`,
    ].filter(Boolean).join('\n');
  }

  async annotate() {
    const { headers: h, fens, moves } = this.game;
    const opening = h.Opening ?? decodeURIComponent(h.ECOUrl?.split('/').pop() ?? '').replaceAll('-', ' ');
    const about = this.branch === undefined ? `Game: ${h.White} (${h.WhiteElo}) - ${h.Black} (${h.BlackElo}), ${ending(this.game)}\nOpening: ${opening || 'unknown'}`
      : `These moves are a side line the user is trying out on the board. ${this.branch ? `It leaves the real game after ${num(this.branch)}${moves[this.branch - 1].san}, and the players of that game never played it.` : 'It leaves the real game at the first move.'} Judge each move on its own merits.\n`
        + 'When you label a move book, add "opening" to its object: the established English name of the opening on the board after that move, such as "Sicilian Defense: Najdorf Variation". Give the broader name when a variation is not certain.';
    const context = () => `${about}\nMoves, with the evaluation after each where known: ${moves.map((m, i) => `${num(i + 1)}${m.san}${this.evals[i + 1] ? ` (${fmt(this.evals[i + 1][0].score)})` : ''}`).join(' ')}`;

    const chunk = async (plies, retry = true) => {
      await Promise.all([plies[0] - 1, ...plies].map((p) => this.waiting[p].done));
      const stats = this.stats();
      const part = plies.map((p) => stats[p - 1]);
      const facts = await Promise.all(part.map((m) => this.factsFor(m)));
      await ask({
        system: SYSTEM, model: MODEL, effort: EFFORT, names: [h.White, h.Black],
        prompt: `${context()}\n\nAnnotate plies ${part.map((m) => m.ply).join(', ')}.\n\n${facts.join('\n\n')}`,
        onLine: (l) => {
          const raw = parseLine(l);
          const m = part.find((x) => x.ply === raw?.ply);
          if (!m || this.comments[m.ply]) return;
          const says = (raw.says ?? []).map((s) => sentence(s, s.from === 'before' ? m.ply - 1 : m.ply, fens)).filter(Boolean);
          if (!says.length) return;
          const c = { ply: m.ply, label: m.labels.includes(raw.label) ? raw.label : m.labels.at(-1), says, eval: String(raw.eval ?? '') };
          if (this.branch !== undefined && c.label === 'book' && typeof raw.opening === 'string') c.opening = raw.opening.trim().slice(0, 90);
          this.comments[m.ply] = c;
          this.emit({ type: 'comment', ...c });
        },
      }).finally(() => this.save());
      const left = plies.filter((p) => !this.comments[p]);
      if (left.length && retry) await chunk(left, false);
    };

    const todo = moves.map((_, i) => i + 1).filter((p) => !this.comments[p]);
    const parts = [];
    for (let i = 0; i < todo.length; i += CHUNK) parts.push(todo.slice(i, i + CHUNK));
    // Several requests at once, earliest moves first.
    const failed = [];
    await Promise.all(Array.from({ length: PARALLEL }, async () => {
      while (parts.length && !failed.length) await chunk(parts.shift()).catch((e) => failed.push(e));
    }));
    if (failed.length) throw failed[0];
  }
}

const reviews = new Map();
/** Returns a review, reading a saved one when no pgn is given. Null when there is nothing to open. */
export function getReview(id, pgn) {
  if (!reviews.has(id)) {
    try { pgn ??= JSON.parse(fs.readFileSync(path.join(DIR, `${id}.json`), 'utf8')).pgn; } catch { return null; }
    reviews.set(id, new Review(id, pgn));
  }
  return reviews.get(id);
}
