// Accuracy from Stockfish evaluations alone: every move is scored by how much of the winning
// chance it gave away, on the same scale as the labels, and a player's accuracy is the plain average.
const SCALE = [[0, 100], [2.5, 90], [5, 75], [10, 50], [20, 20], [40, 0]]; // [winning chance lost, score]

export function moveScore(loss) {
  const i = SCALE.findIndex(([x]) => loss <= x);
  if (i < 0) return 0;
  if (i === 0) return 100;
  const [x0, y0] = SCALE[i - 1], [x1, y1] = SCALE[i];
  return y0 + ((loss - x0) / (x1 - x0)) * (y1 - y0);
}

/** moves: [{ color, loss }]. Returns { w, b } as percentages, null for a side without moves. */
export function accuracy(moves) {
  const side = (c) => {
    const l = moves.filter((m) => m.color === c).map((m) => moveScore(m.loss));
    return l.length ? Math.round((l.reduce((a, b) => a + b, 0) / l.length) * 10) / 10 : null;
  };
  return { w: side('w'), b: side('b') };
}
