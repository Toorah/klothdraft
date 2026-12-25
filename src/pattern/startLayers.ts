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

/** Pieces further apart than this along the surface of a tube are not layers of each other (m). */
const TUBE_REACH = 0.1;

const dot = (a: Triple, b: Triple): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const add = (a: Triple, b: Triple, times = 1): Triple => [a[0] + b[0] * times, a[1] + b[1] * times, a[2] + b[2] * times];
const cross = (a: Triple, b: Triple): Triple => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** A piece and how it lies on the body. */
interface Layer extends PlacedPiece {
  out: Triple;
  /** It goes all the way round, such as a sleeve, so out is a different direction everywhere on it. */
  tube: boolean;
  /** Direction out of the surface at each corner, by number of the corner minus `start`. */
  normals: Triple[];
}

type Range = [low: number, high: number];

function layerOf(positions: number[], piece: PlacedPiece): Layer {
  const { panel, start, end, triangles } = piece;
  const at = (v: number): Triple => [positions[v * 4]!, positions[v * 4 + 1]!, positions[v * 4 + 2]!];
  const sums = Array.from({ length: end - start }, (): Triple => [0, 0, 0]);
  let whole: Triple = [0, 0, 0];
  let area = 0;
  for (let i = 0; i < triangles.length; i += 3) {
    const corners = [triangles[i]!, triangles[i + 1]!, triangles[i + 2]!];
    const [a, b, c] = corners.map(at) as [Triple, Triple, Triple];
    const n = cross(add(b, a, -1), add(c, a, -1));
    for (const v of corners) sums[v - start] = add(sums[v - start]!, n);
    whole = add(whole, n);
    area += Math.hypot(...n);
  }
  let out = rotate(placementRotation(panel.placement), [0, 0, 1]);
  // The half of a tube that was cut may lie on its far side.
  if (panel.placement.wrap?.whole && dot(whole, out) < 0) out = [-out[0], -out[1], -out[2]];
  return {
    ...piece,
    out,
    tube: Math.hypot(...whole) < 0.3 * area,
    normals: sums.map((n) => {
      const length = Math.hypot(...n) || 1;
      return [n[0] / length, n[1] / length, n[2] / length];
    }),
  };
}

/**
 * Range of how far `piece` lies in front of `other` along `out` (m), where one covers the other.
 * Of a tube with `near`, only the side that faces `out` counts. Undefined when they do not cover each other.
 */
function heightRange(positions: number[], piece: Layer, other: Layer, out: Triple, near: boolean): Range | undefined {
  const side = Math.hypot(out[0], out[2]) > 1e-6 ? [out[2], 0, -out[0]] : [1, 0, 0];
  const sideLength = Math.hypot(side[0]!, side[2]!);
  const right: Triple = [side[0]! / sideLength, 0, side[2]! / sideLength];
  const up = cross(out, right);
  const along = (v: number, d: Triple) => positions[v * 4]! * d[0] + positions[v * 4 + 1]! * d[1] + positions[v * 4 + 2]! * d[2];
  let low = Infinity;
  let high = -Infinity;
  type Spot = readonly [number, number, number];
  const measure = (points: Layer, surface: Layer, sign: number, inFaces: boolean) => {
    const counts = (layer: Layer, v: number) => !near || !layer.tube || dot(layer.normals[v - layer.start]!, out) > 0;
    const flat = (v: number): Spot => [along(v, right), along(v, up), along(v, out)];
    const corners = new Map<number, Spot>();
    for (let v = surface.start; v < surface.end; v++) corners.set(v, flat(v));
    const spots: Spot[] = [];
    if (inFaces) {
      for (let i = 0; i < points.triangles.length; i += 3) {
        const face = points.triangles.slice(i, i + 3);
        if (!face.every((v) => counts(points, v))) continue;
        const [a, b, c] = face.map(flat) as [Spot, Spot, Spot];
        spots.push([(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3]);
      }
    } else for (let v = points.start; v < points.end; v++) if (counts(points, v)) spots.push(flat(v));
    const places = [...corners.values()];
    const [xs, ys] = [places.map((p) => p[0]), places.map((p) => p[1])];
    const [left, rightmost, bottom, top] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    for (const [x, y, height] of spots) {
      if (x < left || x > rightmost || y < bottom || y > top) continue;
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
        if (![0, 1, 2].every((k) => counts(surface, surface.triangles[i + k]!))) continue;
        const d = sign * (height - (a[2] + wb * (b[2] - a[2]) + wc * (c[2] - a[2])));
        low = Math.min(low, d);
        high = Math.max(high, d);
      }
    }
  };
  // The corners of two equal pieces meet, and then only the middles of the triangles show that one covers the other.
  for (const inFaces of [false, true]) {
    if (low <= high) break;
    measure(piece, other, 1, inFaces);
    measure(other, piece, -1, inFaces);
  }
  return low <= high ? [low, high] : undefined;
}

/** Range of how far a tube lies outside `other` (m), measured straight out of the tube. */
function tubeRange(positions: number[], tube: Layer, other: Layer): Range | undefined {
  const at = (v: number): Triple => [positions[v * 4]!, positions[v * 4 + 1]!, positions[v * 4 + 2]!];
  const faces: Array<{ a: Triple; u: Triple; v: Triple }> = [];
  for (let i = 0; i < other.triangles.length; i += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => at(other.triangles[i + k]!)) as [Triple, Triple, Triple];
    faces.push({ a, u: add(b, a, -1), v: add(c, a, -1) });
  }
  let low = Infinity;
  let high = -Infinity;
  for (let v = tube.start; v < tube.end; v++) {
    const from = at(v);
    const dir = tube.normals[v - tube.start]!;
    let nearest = Infinity;
    for (const face of faces) {
      const s = add(from, face.a, -1);
      if (Math.hypot(...s) > 2 * TUBE_REACH) continue;
      // Möller-Trumbore, both ways along the line
      const p = cross(dir, face.v);
      const det = dot(face.u, p);
      if (Math.abs(det) < 1e-12) continue;
      const wu = dot(s, p) / det;
      if (wu < 0 || wu > 1) continue;
      const q = cross(s, face.u);
      const wv = dot(dir, q) / det;
      if (wv < 0 || wu + wv > 1) continue;
      const t = dot(face.v, q) / det;
      if (Math.abs(t) < Math.abs(nearest)) nearest = t;
    }
    if (Math.abs(nearest) > TUBE_REACH) continue;
    low = Math.min(low, -nearest);
    high = Math.max(high, -nearest);
  }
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

/** The part of the body a piece is put on. */
const placeOn = ({ panel }: PlacedPiece): string => /-(arm|leg)$/.exec(panel.placement.zone) ? panel.placement.zone : 'body';

/**
 * Range of how far `piece` lies outside `other`, if their order counts. Pieces that go to different sides of the body
 * have no order, and where it is unclear, such as between a sleeve and a front, only pieces that touch have one.
 */
function layerRange(positions: number[], piece: Layer, other: Layer): Range | undefined {
  if (isOneWhole(piece.panel, other.panel)) return undefined;
  const [here, there] = [placeOn(piece), placeOn(other)];
  const same = here === there;
  if (piece.tube && (same || (here === 'body' && !there.endsWith('arm')))) return tubeRange(positions, piece, other);
  const ordered = !piece.tube && !here.endsWith('arm') && !there.endsWith('arm') && (same || here === 'body' || there === 'body');
  if (dot(piece.out, other.out) <= 0.5 && !(ordered && other.tube)) return undefined;
  const range = heightRange(positions, piece, other, piece.out, ordered);
  return ordered || (range && range[0] < LAYER_GAP - 1e-6 && range[1] > -LAYER_GAP + 1e-6) ? range : undefined;
}

/**
 * Moves pieces in `positions` (four values per corner) into the order of the list: a later piece starts outside the
 * earlier ones that it covers. A piece that is out of order moves outwards, or inwards if one on top of it is locked;
 * locked pieces stay. A buttonhole always starts in front of its button. Returns how far each piece was moved, by its
 * id; a tube grows or shrinks instead, and is not in there.
 */
export function separateStartLayers(positions: number[], placed: PlacedPiece[], pairs: ButtonPair[] = []): Map<string, Triple> {
  const layers = buttonOrder(placed, pairs).map((piece) => layerOf(positions, piece));
  const shifts = new Map<string, Triple>();
  const shift = (layer: Layer, distance: number) => {
    const { panel, start, end, tube, out, normals } = layer;
    for (let v = start; v < end; v++) {
      const dir = tube ? normals[v - start]! : out;
      for (let k = 0; k < 3; k++) positions[v * 4 + k]! += distance * dir[k]!;
    }
    if (!tube) shifts.set(panel.id, add(shifts.get(panel.id) ?? [0, 0, 0], out, distance));
  };

  layers.forEach((piece, i) => {
    if (piece.panel.locked) return;
    const earlier = layers.slice(0, i);
    const { out } = piece;
    // Moving clear of one piece can run into the next one.
    for (let pass = 0; pass <= earlier.length; pass++) {
      let move = 0;
      for (const other of earlier) {
        const range = layerRange(positions, piece, other);
        if (range && range[0] < LAYER_GAP - 1e-6) move = Math.max(move, LAYER_GAP - range[0]);
      }
      const height = (v: number) => out.reduce((sum, d, k) => sum + d * positions[v * 4 + k]!, 0);
      for (const { button, hole } of pairs) {
        if (!holds(piece, hole) || !earlier.some((other) => holds(other, button) && dot(out, other.out) > 0.5)) continue;
        const missing = LAYER_GAP - (height(hole) - height(button));
        if (missing > 1e-6) move = Math.max(move, missing);
      }
      if (move === 0) break;
      shift(piece, move);
    }
  });

  // Only a locked piece can still have an earlier one outside it. That one goes under it, and pushes others inwards.
  for (let i = layers.map(({ panel }) => !!panel.locked).lastIndexOf(true) - 1; i >= 0; i--) {
    const piece = layers[i]!;
    if (piece.panel.locked) continue;
    const later = layers.slice(i + 1);
    for (let pass = 0; pass <= later.length; pass++) {
      let move = 0;
      for (const other of later) {
        const range = layerRange(positions, piece, other);
        if (range && range[1] > -LAYER_GAP + 1e-6) move = Math.min(move, -LAYER_GAP - range[1]);
      }
      if (move === 0) break;
      shift(piece, move);
    }
  }
  return shifts;
}
