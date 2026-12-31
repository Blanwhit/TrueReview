// A small pool of Stockfish processes speaking UCI.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import os from 'node:os';
import { Chess } from 'chess.js';

const require = createRequire(import.meta.url);
const ENGINE = path.join(path.dirname(require.resolve('stockfish/package.json')), 'bin', 'stockfish-19-lite-single.js');
const SIZE = Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 3)));

class Engine {
  constructor() {
    this.start();
  }
  start() {
    this.buf = '';
    this.proc = spawn(process.execPath, [ENGINE], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    this.proc.stdout.on('data', (d) => {
      this.buf += d;
      let i;
      while ((i = this.buf.indexOf('\n')) >= 0) {
        const line = this.buf.slice(0, i).trim();
        this.buf = this.buf.slice(i + 1);
        this.onLine?.(line);
      }
    });
    this.proc.stdin.on('error', () => {});
    this.proc.on('exit', () => { this.dead = true; this.onDead?.(); });
    this.send('uci');
    this.send('setoption name Hash value 32');
  }
  send(s) { this.proc.stdin.write(s + '\n'); }

  search({ fen, multipv = 1, movetime = 500, depth = 22 }) {
    if (this.dead) { this.dead = false; this.start(); }
    return new Promise((resolve, reject) => {
      const pvs = [];
      const trace = []; // the first choice at every depth, to see how early a move shows its worth
      const timer = setTimeout(() => this.proc.kill(), movetime + 15000);
      const done = (fn, v) => { clearTimeout(timer); this.onLine = this.onDead = null; fn(v); };
      this.onDead = () => done(reject, new Error('Stockfish stopped'));
      this.onLine = (line) => {
        if (line.startsWith('info') && line.includes(' pv ') && !/ (upper|lower)bound /.test(line)) {
          const m = line.match(/depth (\d+).*? multipv (\d+) score (cp|mate) (-?\d+).* pv (.+)$/);
          if (m) {
            pvs[m[2] - 1] = { depth: +m[1], kind: m[3], value: +m[4], uci: m[5].split(' ') };
            if (m[2] === '1') trace[+m[1]] = { depth: +m[1], kind: m[3], value: +m[4] };
          }
        } else if (line.startsWith('bestmove')) { const out = pvs.filter(Boolean); if (out[0]) out[0].depths = trace.filter(Boolean); done(resolve, out); }
      };
      // Forget earlier positions: remembered ones would make a deep idea look as if it was seen at once.
      this.send('ucinewgame');
      this.send(`setoption name MultiPV value ${multipv}`);
      this.send(`position fen ${fen}`);
      this.send(`go depth ${depth} movetime ${movetime}`);
    });
  }
}

const idle = [];
const queue = [];
let made = 0;

function pump() {
  while (queue.length && (idle.length || made < SIZE)) {
    // Interactive work (a dragged piece, a chat question) goes ahead of a running review.
    const at = Math.max(0, queue.findIndex((j) => j.job.urgent));
    const { job, resolve, reject } = queue.splice(at, 1)[0];
    const engine = idle.pop() ?? (made++, new Engine());
    engine.search(job).then(resolve, reject).finally(() => { idle.push(engine); pump(); });
  }
}

const search = (job) => new Promise((resolve, reject) => { queue.push({ job, resolve, reject }); pump(); });

/** Plays UCI moves from a fen and returns their SAN, stopping at the first illegal one. */
export function toSan(fen, uci, max = 10) {
  const c = new Chess(fen);
  const out = [];
  for (const u of uci.slice(0, max)) {
    try { out.push(c.move({ from: u.slice(0, 2), to: u.slice(2, 4), promotion: u[4] }).san); } catch { break; }
  }
  return out;
}

/**
 * Evaluates a position. Scores are always from White's point of view:
 * { cp } in centipawns, or { mate } in moves (negative when Black mates).
 */
export async function analyse(fen, opts = {}) {
  const c = new Chess(fen);
  if (c.isCheckmate()) return [{ score: { mate: 0, winner: c.turn() === 'w' ? 'b' : 'w' }, uci: [], san: [] }];
  if (c.isDraw()) return [{ score: { cp: 0 }, uci: [], san: [] }];
  const sign = c.turn() === 'w' ? 1 : -1;
  const pvs = await search({ fen, ...opts });
  const score = (p) => (p.kind === 'cp' ? { cp: p.value * sign } : { mate: p.value * sign });
  return pvs.map((p) => ({
    depth: p.depth,
    score: score(p),
    ...(p.depths && { depths: p.depths.map((t) => ({ depth: t.depth, ...score(t) })) }),
    uci: p.uci,
    san: toSan(fen, p.uci),
  }));
}

export function fmt(score) {
  if (!score) return '?';
  if (score.mate === 0) return score.winner === 'w' ? '1-0 (checkmate)' : '0-1 (checkmate)';
  if (score.mate !== undefined) return score.mate > 0 ? `White mates in ${score.mate}` : `Black mates in ${-score.mate}`;
  return (score.cp >= 0 ? '+' : '') + (score.cp / 100).toFixed(1);
}

/** White's expected score, 0..100. */
export function winPct(score) {
  if (score.mate === 0) return score.winner === 'w' ? 100 : 0;
  if (score.mate !== undefined) return score.mate > 0 ? 100 : 0;
  return 100 / (1 + Math.exp(-0.00368208 * Math.max(-1500, Math.min(1500, score.cp))));
}
