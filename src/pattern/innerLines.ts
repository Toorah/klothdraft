// Lines drawn inside a piece. Their points and edges are numbered on from the outline, line after line, and an edge has
// the number of the point it starts at. So a seam or a selection can mean any edge of a piece with one number.
import type { InnerLine, PatternPanel, PatternPoint } from '../types';

/** The outline points, followed by those of the inner lines. */
export function allPoints(panel: PatternPanel): PatternPoint[] {
  return panel.lines ? [panel.points, ...panel.lines.map((line) => line.points)].flat() : panel.points;
}

export interface PointPlace {
  /** The outline or line that holds the point, and its place in there. */
  points: PatternPoint[];
  index: number;
  /** Number of the first point in `points`. */
  start: number;
  /** Undefined for the outline. */
  line?: InnerLine;
}

export function placeOf(panel: PatternPanel, point: number): PointPlace | null {
  if (point < 0) return null;
  let start = 0;
  for (const line of [undefined, ...(panel.lines ?? [])]) {
    const points = line?.points ?? panel.points;
    if (point < start + points.length) return { points, index: point - start, start, line };
    start += points.length;
  }
  return null;
}

/** Number of the point where an edge ends, or null if no edge starts at `edge`. */
export function edgeEnd(panel: PatternPanel, edge: number): number | null {
  const place = placeOf(panel, edge);
  if (!place) return null;
  if (place.index + 1 < place.points.length) return edge + 1;
  return place.line && !place.line.closed ? null : place.start;
}

/** Numbers of all edges, of the outline and the inner lines. */
export function allEdges(panel: PatternPanel): number[] {
  return allPoints(panel).flatMap((_, i) => (edgeEnd(panel, i) === null ? [] : [i]));
}

/** Fewest points the outline or line can have. */
export function minPoints({ line }: PointPlace): number {
  return line && !line.closed ? 2 : 3;
}

export function mapLines(
  lines: InnerLine[] | undefined,
  change: (points: PatternPoint[]) => PatternPoint[],
): InnerLine[] | undefined {
  return lines?.map((line) => ({ ...line, points: change(line.points) }));
}

/** Set or remove the lines of a piece; one without lines has no `lines` at all. */
export function setLines(panel: PatternPanel, lines: InnerLine[] | undefined): void {
  if (lines?.length) panel.lines = lines;
  else delete panel.lines;
}

/** Reflect left to right, keeping the order and so the numbers of the points. */
export function flipPoints(points: PatternPoint[]): PatternPoint[] {
  return points.map((source) => {
    const point = { ...source, x: -source.x };
    if (source.inHandle) point.inHandle = { x: -source.inHandle.x, y: source.inHandle.y };
    if (source.outHandle) point.outHandle = { x: -source.outHandle.x, y: source.outHandle.y };
    return point;
  });
}
