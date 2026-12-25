// Stacks pieces that lie on top of each other at their start positions, so that they start as separate layers.
import { rotate, placementRotation, type Triple } from './placement';
import type { PanelPlacement, PatternPanel } from '../types';

/** Gap between stacked pieces (m); a little more than the simulation keeps between layers. */
const LAYER_GAP = 0.006;

export interface PlacedPiece {
  panel: PatternPanel;
  /** Range of its corners in `positions`. */
  start: number;
  end: number;
  /** Corner indices, three per triangle. */
  triangles: number[];
}

/**
 * Range of how far `piece` lies in front of `other` along `out` (m), where one covers the other.
 * Undefined when they do not cover each other.
 */
function heightRange(positions: number[], piece: PlacedPiece, other: PlacedPiece, out: Triple): [number, number] | undefined {
  const side = Math.hypot(out[0], out[2]) > 1e-6 ? [out[2], 0, -out[0]] : [1, 0, 0];
  const sideLength = Math.hypot(side[0]!, side[2]!);
  const right: Triple = [side[0]! / sideLength, 0, side[2]! / sideLength];
  const up: Triple = [
    out[1] * right[2] - out[2] * right[1],
    out[2] * right[0] - out[0] * right[2],
    out[0] * right[1] - out[1] * right[0],
  ];
  const along = (v: number, d: Triple) => positions[v * 4]! * d[0] + positions[v * 4 + 1]! * d[1] + positions[v * 4 + 2]! * d[2];
  let low = Infinity;
  let high = -Infinity;
  const measure = (points: PlacedPiece, surface: PlacedPiece, sign: number) => {
    const flat = (v: number) => [along(v, right), along(v, up), along(v, out)] as const;
    const corners = new Map<number, readonly [number, number, number]>();
    for (let v = surface.start; v < surface.end; v++) corners.set(v, flat(v));
    for (let v = points.start; v < points.end; v++) {
      const [x, y, height] = flat(v);
      for (let i = 0; i < surface.triangles.length; i += 3) {
        const [a, b, c] = [0, 1, 2].map((k) => corners.get(surface.triangles[i + k]!)!) as [Triple, Triple, Triple];
        if (x < Math.min(a[0], b[0], c[0]) || x > Math.max(a[0], b[0], c[0])) continue;
        if (y < Math.min(a[1], b[1], c[1]) || y > Math.max(a[1], b[1], c[1])) continue;
        const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        if (Math.abs(area) < 1e-10) continue;
        const wb = ((x - a[0]) * (c[1] - a[1]) - (y - a[1]) * (c[0] - a[0])) / area;
        const wc = ((b[0] - a[0]) * (y - a[1]) - (b[1] - a[1]) * (x - a[0])) / area;
        // Pieces that only touch along an edge do not cover each other.
        if (wb < 0.01 || wc < 0.01 || wb + wc > 0.99) continue;
        const d = sign * (height - (a[2] + wb * (b[2] - a[2]) + wc * (c[2] - a[2])));
        low = Math.min(low, d);
        high = Math.max(high, d);
      }
    }
  };
  measure(piece, other, 1);
  measure(other, piece, -1);
  return low <= high ? [low, high] : undefined;
}

/** A button and the buttonhole that goes over it, as corner indices. */
export interface ButtonPair {
  button: number;
  hole: number;
}

/** Whether two pieces are parts of one that was cut, still where it was. They lie side by side, also when rolled up. */
function isOneWhole({ placement: a }: PatternPanel, { placement: b }: PatternPanel): boolean {
  const where = ({ position: { x, y, z }, rotationX = 0, rotationY, rotationZ = 0 }: PanelPlacement) => [x, y, z, rotationX, rotationY, rotationZ].join();
  return !!a.wrap?.whole && a.wrap.whole === b.wrap?.whole && where(a) === where(b);
}

const holds = ({ start, end }: PlacedPiece, corner: number): boolean => corner >= start && corner < end;

/** The pieces with each buttonhole after its button, so that it is stacked on top. */
function buttonOrder(pieces: PlacedPiece[], pairs: ButtonPair[]): PlacedPiece[] {
  const order = [...pieces];
  for (const { button, hole } of pairs) {
    const under = order.findIndex((p) => holds(p, button));
    const over = order.findIndex((p) => holds(p, hole));
    if (over < under) order.splice(under, 0, ...order.splice(over, 1));
  }
  return order;
}

/**
 * Moves pieces outwards in `positions` (four values per corner) until those facing the same way no longer touch or cut
 * through each other. The later piece in the list ends up on top; pieces that are already apart stay where they are,
 * except that a buttonhole always starts in front of its button.
 */
export function separateStartLayers(positions: number[], placed: PlacedPiece[], pairs: ButtonPair[] = []): void {
  const pieces = buttonOrder(placed, pairs);
  const outward = pieces.map(({ panel }) => rotate(placementRotation(panel.placement), [0, 0, 1]));
  pieces.forEach((piece, i) => {
    const out = outward[i]!;
    const earlier = pieces.slice(0, i).filter((_, j) => {
      if (isOneWhole(piece.panel, pieces[j]!.panel)) return false;
      const other = outward[j]!;
      return out[0] * other[0] + out[1] * other[1] + out[2] * other[2] > 0.5;
    });
    // Moving clear of one piece can run into the next one.
    for (let pass = 0; pass <= earlier.length; pass++) {
      let move = 0;
      for (const other of earlier) {
        const range = heightRange(positions, piece, other, out);
        if (range && range[0] < LAYER_GAP - 1e-6 && range[1] > -LAYER_GAP + 1e-6) move = Math.max(move, LAYER_GAP - range[0]);
      }
      const height = (v: number) => out.reduce((sum, d, k) => sum + d * positions[v * 4 + k]!, 0);
      for (const { button, hole } of pairs) {
        if (!holds(piece, hole) || !earlier.some((other) => holds(other, button))) continue;
        const missing = LAYER_GAP - (height(hole) - height(button));
        if (missing > 1e-6) move = Math.max(move, missing);
      }
      if (move === 0) break;
      for (let v = piece.start; v < piece.end; v++) {
        for (let k = 0; k < 3; k++) positions[v * 4 + k]! += move * out[k]!;
      }
    }
  });
}
