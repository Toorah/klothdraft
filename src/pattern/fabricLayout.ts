// Lays pieces out on a roll of fabric with their grain along the roll. The length found is enough for that layout;
// a shorter one may exist, because trying every arrangement would take far too long.
import type { PatternPanel, Vec2 } from '../types';
import { cutLine, grainOf } from './marks';

/** The fabric is divided into squares of this size (cm), of which a piece takes every one it touches. */
const CELL = 0.5;
/** Orders of the pieces to try. */
const TRIES = 150;

export interface PlacedPiece {
  panel: PatternPanel;
  /** The outline to cut, on the fabric. */
  outline: Vec2[];
  /** Lies with its top towards the start of the roll. */
  turned: boolean;
  /** From the piece's own coordinates to the fabric: x along the roll, y across it (cm). */
  toFabric(p: Vec2): Vec2;
}

export interface FabricLayout {
  /** How much of the roll the pieces take (cm). */
  length: number;
  placed: PlacedPiece[];
  /** Pieces that are wider than the fabric, with their width across the grain (cm). */
  tooWide: Array<{ panel: PatternPanel; width: number }>;
}

/** A piece turned to lie along the roll, with its lowest x and y at 0. */
interface Shape {
  turned: boolean;
  length: number;
  width: number;
  /** For each column along the roll, the first and last square taken across it, for each stretch of them. */
  columns: Array<Array<[number, number]>>;
  move(p: Vec2): Vec2;
}

interface Piece {
  panel: PatternPanel;
  cut: Vec2[];
  area: number;
  /** One for each way round it may lie. */
  shapes: Shape[];
}

interface Spot {
  shape: Shape;
  col: number;
  row: number;
}

/** The squares that an outline touches or encloses, as stretches in each column. */
function columnsOf(outline: Vec2[], length: number, width: number): Shape['columns'] {
  const cols = Math.max(1, Math.ceil(length / CELL - 1e-6));
  const rows = Math.max(1, Math.ceil(width / CELL - 1e-6));
  const OPEN = 0;
  const EDGE = 1;
  const OUTSIDE = 2;
  // One more square on every side, so that all of the outside is connected.
  const stride = rows + 2;
  const grid = new Uint8Array((cols + 2) * stride);
  const index = (v: number, count: number) => Math.max(0, Math.min(count - 1, Math.floor(v / CELL)));
  outline.forEach((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const [left, right] = a.x <= b.x ? [a, b] : [b, a];
    const yAt = (x: number) =>
      right.x - left.x < 1e-9 ? right.y : left.y + ((right.y - left.y) * (x - left.x)) / (right.x - left.x);
    const last = index(right.x, cols);
    for (let col = index(left.x, cols); col <= last; col += 1) {
      const from = left.x >= col * CELL ? left.y : yAt(col * CELL);
      const to = right.x <= (col + 1) * CELL ? right.y : yAt((col + 1) * CELL);
      const end = index(Math.max(from, to), rows);
      for (let row = index(Math.min(from, to), rows); row <= end; row += 1) grid[(col + 1) * stride + row + 1] = EDGE;
    }
  });
  const queue = [0];
  grid[0] = OUTSIDE;
  while (queue.length > 0) {
    const at = queue.pop()!;
    const row = at % stride;
    for (const next of [at - stride, at + stride, row > 0 ? at - 1 : -1, row < stride - 1 ? at + 1 : -1]) {
      if (next < 0 || next >= grid.length || grid[next] !== OPEN) continue;
      grid[next] = OUTSIDE;
      queue.push(next);
    }
  }
  return Array.from({ length: cols }, (_, col) => {
    const stretches: Array<[number, number]> = [];
    for (let row = 0; row < rows; row += 1) {
      if (grid[(col + 1) * stride + row + 1] === OUTSIDE) continue;
      const before = stretches.at(-1);
      if (before?.[1] === row - 1) before[1] = row;
      else stretches.push([row, row]);
    }
    return stretches;
  });
}

function shapeOf(panel: PatternPanel, cut: Vec2[], turned: boolean): Shape {
  const angle = (turned ? Math.PI : 0) - grainOf(panel);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  const turn = ({ x, y }: Vec2): Vec2 => ({ x: x * cos - y * sin, y: x * sin + y * cos });
  const points = cut.map(turn);
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  const [minX, minY] = [Math.min(...xs), Math.min(...ys)];
  const [length, width] = [Math.max(...xs) - minX, Math.max(...ys) - minY];
  const move = (p: Vec2): Vec2 => {
    const { x, y } = turn(p);
    return { x: x - minX, y: y - minY };
  };
  return { turned, length, width, columns: columnsOf(cut.map(move), length, width), move };
}

/**
 * Places the pieces one after the other, each as near the start of the roll as it goes. Gives up once the layout gets
 * longer than `limit`.
 */
function arrange(pieces: Piece[], fabricWidth: number, limit = Infinity): { spots: Spot[]; length: number } | null {
  // A piece as wide as the fabric may need part of a square at the edge.
  const rows = Math.ceil(fabricWidth / CELL - 1e-6) + 1;
  /** For each column of the fabric, the last taken row up to each row, or -1. */
  const taken: Int16Array[] = [];
  /** The first row from `row` on where the piece may be free, which is `row` itself only if it is. */
  const nextRow = ({ columns }: Shape, col: number, row: number): number => {
    for (let i = 0; i < columns.length && col + i < taken.length; i += 1) {
      const lastTaken = taken[col + i]!;
      for (const [from, to] of columns[i]!) {
        const hit = lastTaken[row + to]!;
        if (hit >= row + from) return hit - from + 1;
      }
    }
    return row;
  };
  const find = (shape: Shape): Spot | null => {
    const lastRow = Math.floor((fabricWidth - shape.width) / CELL + 1e-6);
    for (let col = 0; col * CELL + shape.length <= limit + 1e-6; col += 1) {
      for (let row = 0; row <= lastRow; ) {
        const next = nextRow(shape, col, row);
        if (next === row) return { shape, col, row };
        row = next;
      }
    }
    return null;
  };

  const spots: Spot[] = [];
  for (const { shapes } of pieces) {
    const found = shapes.map(find).filter((spot) => spot !== null);
    if (found.length === 0) return null;
    const spot = found.reduce((best, other) => (other.col < best.col ? other : best));
    spots.push(spot);
    // Take the squares around the piece too, which keeps the next piece at least CELL away.
    const { columns } = spot.shape;
    for (let i = -1; i <= columns.length; i += 1) {
      const col = spot.col + i;
      if (col < 0) continue;
      while (taken.length <= col) taken.push(new Int16Array(rows).fill(-1));
      const lastTaken = taken[col]!;
      for (const [from, to] of [...(columns[i - 1] ?? []), ...(columns[i] ?? []), ...(columns[i + 1] ?? [])]) {
        const end = Math.min(rows, spot.row + to + 2);
        for (let row = Math.max(0, spot.row + from - 1); row < end; row += 1) lastTaken[row] = row;
      }
      for (let row = 1; row < rows; row += 1) lastTaken[row] = Math.max(lastTaken[row]!, lastTaken[row - 1]!);
    }
  }
  return { spots, length: Math.max(0, ...spots.map(({ shape, col }) => col * CELL + shape.length)) };
}

function polygonArea(points: Vec2[]): number {
  return Math.abs(points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length]!;
    return sum + a.x * b.y - b.x * a.y;
  }, 0)) / 2;
}

/** `mayTurn`: pieces may lie with their top towards either end of the roll. */
export function layOnFabric(panels: PatternPanel[], fabricWidth: number, mayTurn: boolean): FabricLayout {
  const tooWide: FabricLayout['tooWide'] = [];
  const pieces: Piece[] = [];
  for (const panel of panels) {
    if (panel.points.length < 3) continue;
    const cut = cutLine(panel.points);
    const upright = shapeOf(panel, cut, false);
    if (upright.width > fabricWidth + 1e-6) tooWide.push({ panel, width: upright.width });
    else pieces.push({ panel, cut, area: polygonArea(cut), shapes: mayTurn ? [upright, shapeOf(panel, cut, true)] : [upright] });
  }

  // Start with the best of a few usual orders, then keep swapping two pieces as long as that does not make it longer.
  const sorted = (size: (piece: Piece) => number) => [...pieces].sort((a, b) => size(b) - size(a));
  let [order, ...others]: [Piece[], ...Piece[][]] = [
    sorted((p) => p.area),
    sorted((p) => p.shapes[0]!.length),
    sorted((p) => p.shapes[0]!.width),
  ];
  let best = arrange(order, fabricWidth)!;
  const keyOf = (pieces: Piece[]) => pieces.map((p) => p.panel.id).join();
  const tried = new Set([keyOf(order)]);
  const attempt = (other: Piece[]) => {
    const key = keyOf(other);
    if (tried.has(key)) return;
    tried.add(key);
    const result = arrange(other, fabricWidth, best.length);
    if (result) [order, best] = [other, result];
  };
  others.forEach(attempt);
  const shortest = Math.max(
    0,
    pieces.reduce((sum, p) => sum + p.area, 0) / fabricWidth,
    ...pieces.map((p) => p.shapes[0]!.length),
  );
  // Always the same numbers, so that the same pieces give the same layout.
  let seed = 1;
  const random = (count: number) => {
    seed = (seed * 48271) % 2147483647;
    return seed % count;
  };
  for (let i = 0; i < TRIES && pieces.length > 1 && best.length > shortest + 1e-6; i += 1) {
    const a = random(pieces.length);
    const b = (a + 1 + random(pieces.length - 1)) % pieces.length;
    const other = [...order];
    [other[a], other[b]] = [other[b]!, other[a]!];
    attempt(other);
  }

  const placed = order.map(({ panel, cut }, i): PlacedPiece => {
    const { shape, col, row } = best.spots[i]!;
    const toFabric = (p: Vec2): Vec2 => {
      const { x, y } = shape.move(p);
      return { x: x + col * CELL, y: y + row * CELL };
    };
    return { panel, outline: cut.map(toFabric), turned: shape.turned, toFabric };
  });
  return { length: best.length, placed, tooWide };
}
