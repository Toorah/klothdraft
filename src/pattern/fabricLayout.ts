// Lays pieces out on a roll of fabric with their grain along the roll. The length found is enough for that layout;
// a shorter one may exist, because trying every arrangement would take far too long.
import type { LayoutSpot, PatternPanel, SavedLayout, Seam, Vec2 } from '../types';
import { polygonCentroid } from './curve';
import { inPolygon, linePolygon, touches } from './holes';
import { cutLine, edgePath, grainOf } from './marks';
import { wornPieces } from './layers';
import { alongRun, edgeRun } from './seamRuns';
import { isCord } from './ties';

/** The fabric is divided into squares of this size (cm), of which a piece takes every one it touches. */
const CELL = 0.5;
/** Orders of the pieces to try. */
const TRIES = 150;
/** How far two outlines may differ and still be cut together (cm). */
const SAME = 0.1;

/** The pieces that are cut from fabric. Cords are not. */
export function fabricPieces(project: Parameters<typeof wornPieces>[0]): PatternPanel[] {
  return wornPieces(project).filter((panel) => !isCord(panel));
}

export type LayoutOptions = Pick<SavedLayout, 'width' | 'folded' | 'turn' | 'match' | 'along' | 'across'>;

/**
 * How a piece is cut: on flat fabric; two pieces that mirror each other at once, from folded fabric; half of it, on the
 * fold; or from one of the two layers only.
 */
export type CutWay = 'flat' | 'pair' | 'fold' | 'single';

export interface PlacedPiece {
  /** Of its first pattern piece. */
  id: string;
  name: string;
  /** One, or the two of a pair. The first is the one that is drawn. */
  panels: PatternPanel[];
  way: CutWay;
  /** Its corner nearest the start of the roll and the lower edge of the fabric. */
  x: number;
  y: number;
  /** The outline to cut, on the fabric. */
  outline: Vec2[];
  /** Lies with its top towards the start of the roll. */
  turned: boolean;
  /** From the piece's own coordinates to the fabric: x along the roll, y across it (cm). On the fold, y is 0. */
  toFabric(p: Vec2): Vec2;
  /** The nearest place where the piece may lie: on the fabric, on the fold, and in step with its neighbours. */
  snap(at: Vec2): Vec2;
}

export interface FabricLayout {
  /** How much of the roll the pieces take (cm). */
  length: number;
  /** Across the roll, which is half as much if it is folded (cm). */
  width: number;
  folded: boolean;
  placed: PlacedPiece[];
  /** Pieces that are wider than the fabric, with their width across the grain (cm). */
  tooWide: Array<{ name: string; width: number }>;
  /** Pieces that cannot be moved far enough to match across the fabric. */
  unmatched: PlacedPiece[];
  /** Pieces that lie over each other, which only happens when they are moved by hand. */
  overlaps: Array<[PlacedPiece, PlacedPiece]>;
  /** Whether the places given were used. */
  byHand: boolean;
}

/** Places along one direction: every `step` from `from` on, from 0 to `to`. No step is anywhere, tried CELL by CELL. */
interface Places {
  from: number;
  step?: number;
  to: number;
}

/** A piece turned to lie along the roll, with its lowest x and y at 0. */
interface Shape {
  turned: boolean;
  length: number;
  width: number;
  outline: Vec2[];
  /** For each column along the roll, the first and last square taken across it, for each stretch of them. */
  columns: Array<Array<[number, number]>>;
  move(p: Vec2): Vec2;
}

interface Piece {
  panels: PatternPanel[];
  way: CutWay;
  area: number;
  /** One for each way round it may lie. */
  shapes: Shape[];
  along: Places;
  across: Places;
}

interface Spot {
  shape: Shape;
  x: number;
  y: number;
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

const turnTo = (panel: PatternPanel, turned: boolean) => {
  const angle = (turned ? Math.PI : 0) - grainOf(panel);
  const [cos, sin] = [Math.cos(angle), Math.sin(angle)];
  return ({ x, y }: Vec2): Vec2 => ({ x: x * cos - y * sin, y: x * sin + y * cos });
};

const extent = (values: number[]): [number, number] => [Math.min(...values), Math.max(...values)];

/** The part of an outline above a line at height `y`. */
function above(outline: Vec2[], y: number): Vec2[] {
  return outline.flatMap((a, i) => {
    const b = outline[(i + 1) % outline.length]!;
    const kept = a.y >= y ? [a] : [];
    if (a.y >= y !== b.y >= y) kept.push({ x: a.x + ((b.x - a.x) * (y - a.y)) / (b.y - a.y), y });
    return kept;
  });
}

/** `onFold`: only the half that is cut, with the middle of the piece at y = 0. */
function shapeOf(panel: PatternPanel, cut: Vec2[], turned: boolean, onFold: boolean): Shape {
  const turn = turnTo(panel, turned);
  const points = cut.map(turn);
  const [minX, maxX] = extent(points.map((p) => p.x));
  const [low, maxY] = extent(points.map((p) => p.y));
  const minY = onFold ? (low + maxY) / 2 : low;
  const [length, width] = [maxX - minX, maxY - minY];
  const move = (p: Vec2): Vec2 => {
    const { x, y } = turn(p);
    return { x: x - minX, y: y - minY };
  };
  const outline = (onFold ? above(points, minY) : points).map(({ x, y }) => ({ x: x - minX, y: y - minY }));
  return { turned, length, width, outline, columns: columnsOf(outline, length, width), move };
}

/** The same squares and the ones next to them, so that the piece may lie anywhere between two squares. */
function loosen(columns: Shape['columns']): Shape['columns'] {
  return Array.from({ length: columns.length + 1 }, (_, i) =>
    [...(columns[i - 1] ?? []), ...(columns[i] ?? [])].map(([from, to]): [number, number] => [from, to + 1]),
  );
}

/* Folded fabric */

/** Everything that is cut of a piece, turned along the roll: the outline first, then its holes and slits. */
function cutsOf(panel: PatternPanel, cut: Vec2[]): Vec2[][] {
  const inner = (panel.lines ?? []).filter((line) => line.cut === 'hole' || line.cut === 'slit').map((line) =>
    line.closed ? linePolygon(line) : line.points.slice(1).flatMap((_, i) => edgePath(line.points, i, i + 1).points),
  );
  const turned = [cut, ...inner].map((points) => points.map(turnTo(panel, false)));
  const minX = Math.min(...turned[0]!.map((p) => p.x));
  const [low, high] = extent(turned[0]!.map((p) => p.y));
  return turned.map((points) => points.map(({ x, y }) => ({ x: x - minX, y: y - (low + high) / 2 })));
}

function distanceTo(p: Vec2, line: Vec2[]): number {
  return Math.min(...line.map((a, i) => {
    const b = line[(i + 1) % line.length]!;
    const [dx, dy] = [b.x - a.x, b.y - a.y];
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy);
  }));
}

/** Whether two pieces come out of one cut through both layers. With itself: whether it can be cut on the fold. */
function areMirrored(one: Vec2[][], two: Vec2[][]): boolean {
  const covers = (lines: Vec2[][], others: Vec2[][]) =>
    lines.every((line, i) =>
      others.some((other, j) => (i === 0) === (j === 0) && line.every((p) => distanceTo({ x: p.x, y: -p.y }, other) < SAME)),
    );
  return one.length === two.length && covers(one, two) && covers(two, one);
}

/** Decides what is cut together, on the fold, or from one layer. */
function foldPieces(panels: PatternPanel[], cuts: Map<PatternPanel, Vec2[]>): Array<Pick<Piece, 'panels' | 'way'>> {
  const all = panels.map((panel) => ({ panel, cuts: cutsOf(panel, cuts.get(panel)!) }));
  const pieces: Array<Pick<Piece, 'panels' | 'way'>> = [];
  while (all.length > 0) {
    const { panel, cuts: own } = all.shift()!;
    // Linked pieces first: another piece may have the same shape.
    const linked = all.findIndex((o) => o.panel.id === panel.mirrorId && areMirrored(own, o.cuts));
    const other = linked >= 0 ? linked : all.findIndex((o) => areMirrored(own, o.cuts));
    if (other >= 0) pieces.push({ panels: [panel, all.splice(other, 1)[0]!.panel], way: 'pair' });
    else pieces.push({ panels: [panel], way: areMirrored(own, own) ? 'fold' : 'single' });
  }
  return pieces;
}

/* Stripes and checks */

/**
 * For each piece, where its corner has to be, give or take whole repeats, so that the pattern of the fabric runs on
 * over its seams. A piece can only be fitted to one neighbour, so the longest seams go first. A seam that runs with the
 * grain matches from its lower end up, one across the grain from its middle.
 */
function matchPieces(pieces: Piece[], seams: Seam[]): Map<Piece, Vec2> {
  const pieceOf = (id: string) => pieces.find((piece) => piece.panels[0]!.id === id);
  const links = seams.flatMap((seam) => {
    const [a, b] = [pieceOf(seam.panelA), pieceOf(seam.panelB)];
    if (!a || !b || a === b) return [];
    const [panelA, panelB] = [a.panels[0]!, b.panels[0]!];
    const [runA, runB] = [edgeRun(panelA, seam.edgeA, seam.countA), edgeRun(panelB, seam.edgeB, seam.countB)];
    if (runA.length === 0 || runB.length === 0) return [];
    const sideA = alongRun(panelA, runA, 3).map(a.shapes[0]!.move);
    const sideB = alongRun(panelB, runB, 3).map(b.shapes[0]!.move);
    if (seam.reversed) sideB.reverse();
    const [start, , end] = sideA as [Vec2, Vec2, Vec2];
    const rise = end.x - start.x;
    const length = Math.hypot(rise, end.y - start.y);
    const at = Math.abs(rise) < length / 2 ? 1 : rise > 0 ? 0 : 2;
    return [{ a, b, onA: sideA[at]!, onB: sideB[at]!, length }];
  }).sort((p, q) => q.length - p.length);

  const places = new Map<Piece, Vec2>();
  for (const first of [...pieces].sort((p, q) => q.area - p.area)) {
    if (places.has(first)) continue;
    places.set(first, { x: 0, y: 0 });
    for (;;) {
      const link = links.find(({ a, b }) => places.has(a) !== places.has(b));
      if (!link) break;
      const [from, to, onFrom, onTo] = places.has(link.a)
        ? [link.a, link.b, link.onA, link.onB]
        : [link.b, link.a, link.onB, link.onA];
      const { x, y } = places.get(from)!;
      places.set(to, { x: x + onFrom.x - onTo.x, y: y + onFrom.y - onTo.y });
    }
  }
  return places;
}

const inStep = (at: number, step: number): number => ((at % step) + step) % step;

/** The first of these places from `at` on, or null. */
function placeFrom({ from, step, to }: Places, at: number): number | null {
  const place = step ? from + Math.max(0, Math.ceil((at - from) / step - 1e-9)) * step : at;
  return place <= to + 1e-6 ? place : null;
}

function nearestPlace({ from, step, to }: Places, at: number): number {
  if (!step) return Math.max(0, Math.min(to, at));
  const count = Math.max(0, Math.floor((to - from) / step + 1e-6));
  return from + Math.max(0, Math.min(count, Math.round((at - from) / step))) * step;
}

/**
 * Places the pieces one after the other, each as near the start of the roll as it goes. Gives up once the layout gets
 * longer than `limit`.
 */
function arrange(pieces: Piece[], fabricWidth: number, limit = Infinity): { spots: Spot[]; length: number } | null {
  // A piece as wide as the fabric may need part of a square at the edge, and one more if it lies between two squares.
  const rows = Math.ceil(fabricWidth / CELL - 1e-6) + 2;
  /** For each column of the fabric, the last taken row up to each row, or -1. */
  const taken: Int16Array[] = [];
  const cellOf = (at: number) => Math.floor(at / CELL + 1e-6);
  /** The first row from `row` on where the piece may be free, which is `row` itself only if it is. */
  const nextRow = ({ columns }: Shape, col: number, row: number): number => {
    for (let i = 0; i < columns.length && col + i < taken.length; i += 1) {
      const lastTaken = taken[col + i]!;
      for (const [from, to] of columns[i]!) {
        const hit = lastTaken[Math.min(row + to, rows - 1)]!;
        if (hit >= row + from) return hit - from + 1;
      }
    }
    return row;
  };
  const find = (shape: Shape, { along, across }: Piece): Spot | null => {
    for (let x = placeFrom(along, 0)!; x + shape.length <= limit + 1e-6; x += along.step ?? CELL) {
      for (let y = placeFrom(across, 0); y !== null; ) {
        const row = cellOf(y);
        const next = nextRow(shape, cellOf(x), row);
        if (next === row) return { shape, x, y };
        y = placeFrom(across, next * CELL);
      }
    }
    return null;
  };

  const spots: Spot[] = [];
  for (const piece of pieces) {
    const found = piece.shapes.map((shape) => find(shape, piece)).filter((spot) => spot !== null);
    if (found.length === 0) return null;
    const spot = found.reduce((best, other) => (other.x < best.x ? other : best));
    spots.push(spot);
    // Take the squares around the piece too, which keeps the next piece at least CELL away.
    const { columns } = spot.shape;
    const [firstCol, firstRow] = [cellOf(spot.x), cellOf(spot.y)];
    for (let i = -1; i <= columns.length; i += 1) {
      const col = firstCol + i;
      if (col < 0) continue;
      while (taken.length <= col) taken.push(new Int16Array(rows).fill(-1));
      const lastTaken = taken[col]!;
      for (const [from, to] of [...(columns[i - 1] ?? []), ...(columns[i] ?? []), ...(columns[i + 1] ?? [])]) {
        const end = Math.min(rows, firstRow + to + 2);
        for (let row = Math.max(0, firstRow + from - 1); row < end; row += 1) lastTaken[row] = row;
      }
      for (let row = 1; row < rows; row += 1) lastTaken[row] = Math.max(lastTaken[row]!, lastTaken[row - 1]!);
    }
  }
  return { spots, length: Math.max(0, ...spots.map(({ shape, x }) => x + shape.length)) };
}

function polygonArea(points: Vec2[]): number {
  return Math.abs(points.reduce((sum, a, i) => {
    const b = points[(i + 1) % points.length]!;
    return sum + a.x * b.y - b.x * a.y;
  }, 0)) / 2;
}

/** The order and the places that give the shortest layout found. */
function shortestLayout(pieces: Piece[], fabricWidth: number): { order: Piece[]; spots: Spot[] } {
  // Start with the best of a few usual orders, then keep swapping two pieces as long as that does not make it longer.
  const sorted = (size: (piece: Piece) => number) => [...pieces].sort((a, b) => size(b) - size(a));
  let [order, ...others]: [Piece[], ...Piece[][]] = [
    sorted((p) => p.area),
    sorted((p) => p.shapes[0]!.length),
    sorted((p) => p.shapes[0]!.width),
  ];
  let best = arrange(order, fabricWidth)!;
  const keyOf = (some: Piece[]) => some.map((p) => p.panels[0]!.id).join();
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
  return { order, spots: best.spots };
}

/**
 * `turn`: pieces may lie with their top towards either end of the roll. `match`: the pattern of the fabric, which
 * repeats every `along` and `across`, runs on over the seams; pieces are then neither folded nor turned. `handSpots`
 * are places set by hand, used if they are for the same pieces.
 */
export function layOnFabric(
  panels: PatternPanel[],
  seams: Seam[],
  options: LayoutOptions,
  handSpots: LayoutSpot[] = [],
): FabricLayout {
  const match = !!options.match;
  const folded = !!options.folded && !match;
  const mayTurn = !!options.turn && !match;
  const fabricWidth = folded ? options.width / 2 : options.width;
  const usable = panels.filter((panel) => panel.points.length >= 3);
  const cuts = new Map(usable.map((panel) => [panel, cutLine(panel.points)]));

  const tooWide: FabricLayout['tooWide'] = [];
  const pieces: Piece[] = [];
  const parts = folded ? foldPieces(usable, cuts) : usable.map((panel) => ({ panels: [panel], way: 'flat' as const }));
  for (const { panels: own, way } of parts) {
    const cut = cuts.get(own[0]!)!;
    const shapes = (mayTurn ? [false, true] : [false]).map((turned) => shapeOf(own[0]!, cut, turned, way === 'fold'));
    const { width } = shapes[0]!;
    if (width > fabricWidth + 1e-6) {
      tooWide.push(...own.map(({ name }) => ({ name, width: way === 'fold' ? 2 * width : width })));
      continue;
    }
    pieces.push({
      panels: own,
      way,
      area: polygonArea(shapes[0]!.outline),
      shapes,
      along: { from: 0, to: Infinity },
      across: { from: 0, to: way === 'fold' ? 0 : Math.max(0, fabricWidth - width) },
    });
  }

  const unmatched = new Set<Piece>();
  if (match) {
    const { along, across } = options;
    for (const [piece, at] of matchPieces(pieces, seams)) {
      if (along) piece.along = { ...piece.along, from: inStep(at.x, along), step: along };
      if (across) {
        const from = inStep(at.y, across);
        if (from <= piece.across.to + 1e-6) piece.across = { ...piece.across, from, step: across };
        else unmatched.add(piece);
      }
      for (const shape of piece.shapes) shape.columns = loosen(shape.columns);
    }
  }

  const byId = new Map(handSpots.map((spot) => [spot.id, spot]));
  const byHand = pieces.length > 0 && byId.size === pieces.length && pieces.every((p) => byId.has(p.panels[0]!.id));
  const { order, spots } = byHand
    ? {
        order: pieces,
        spots: pieces.map(({ panels: [panel], shapes, along, across }): Spot => {
          const { x, y, turned } = byId.get(panel!.id)!;
          return {
            shape: shapes.find((shape) => shape.turned === !!turned) ?? shapes[0]!,
            x: nearestPlace(along, x),
            y: nearestPlace(across, y),
          };
        }),
      }
    : shortestLayout(pieces, fabricWidth);

  const placed = order.map(({ panels: own, way, along, across }, i): PlacedPiece => {
    const { shape, x, y } = spots[i]!;
    const shift = (p: Vec2): Vec2 => ({ x: p.x + x, y: p.y + y });
    return {
      id: own[0]!.id,
      name: own.map((panel) => panel.name).join(' + '),
      panels: own,
      way,
      x,
      y,
      outline: shape.outline.map(shift),
      turned: shape.turned,
      toFabric: (p) => shift(shape.move(p)),
      snap: (at) => ({ x: nearestPlace(along, at.x), y: nearestPlace(across, at.y) }),
    };
  });

  const overlaps: FabricLayout['overlaps'] = [];
  if (byHand) {
    placed.forEach((one, i) => {
      for (const two of placed.slice(i + 1)) {
        const [a, b] = [one.outline, two.outline];
        const within = (p: Vec2[], q: Vec2[]) => inPolygon(p[0]!, q) || (inPolygon(polygonCentroid(p), p) && inPolygon(polygonCentroid(p), q));
        if (touches(a, b, false, 0.01) || within(a, b) || within(b, a)) overlaps.push([one, two]);
      }
    });
  }
  return {
    length: Math.max(0, ...spots.map(({ shape, x }) => x + shape.length)),
    width: fabricWidth,
    folded,
    placed,
    tooWide,
    unmatched: placed.filter((_, i) => unmatched.has(order[i]!)),
    overlaps,
    byHand,
  };
}
