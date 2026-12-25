// Cuts a piece in two along a line drawn inside it. Seams, marks, lines and buttons go with the half they are on, and a
// seam that runs past the cut is divided there, for which the edge on its other side gets a point at the same place.
import type { InnerLine, PatternPanel, PatternPoint, Seam, Vec2 } from '../types';
import { setButtons } from './closures';
import { insertPoint } from './editEdges';
import { inPolygon, linePolygon, side, touches } from './holes';
import { setLines } from './innerLines';
import { dartShape, edgePath, nearestFraction, paramAt, pointOn } from './marks';
import { pleatFolds, pleatRoom } from './pleats';
import { findTwin, mirrorEdge, syncTwin } from './mirrorLink';
import { edgeRun, mirrorRun, pathOf, placeOnRun, runCorners, setSeamSide } from './seamRuns';
import { startsFlat, wrapOf } from './triangulate';
import { bodyPiece, turnPoints } from './turn';

/** An end of the line this close to the outline is moved onto it (cm). */
export const CUT_REACH = 1;
/** An end this close to a point of the outline uses that point, so that no tiny edge is left (cm). */
const SAME_POINT = 0.3;
/** The two halves are moved this far apart on the table (cm). */
const CUT_GAP = 4;
/** A half has to be larger than this (cm²). */
const MIN_AREA = 1;

type Side = 'A' | 'B';

/** Why a line cannot cut its piece: it does not go from edge to edge, leaves the piece or crosses itself, or something is in the way. */
export type CutProblem = 'ends' | 'path' | 'blocked';

/** A place on the outline: curve parameter `t` of an edge, 0 being the point it starts at. */
interface OutlinePlace {
  edge: number;
  t: number;
  at: Vec2;
}

const distance = (a: Vec2, b: Vec2): number => Math.hypot(a.x - b.x, a.y - b.y);

const area = (polygon: Vec2[]): number =>
  polygon.reduce((sum, a, i) => {
    const b = polygon[(i + 1) % polygon.length]!;
    return sum + (a.x * b.y - b.x * a.y) / 2;
  }, 0);

function openPath(points: PatternPoint[]): Vec2[] {
  return [...points.slice(1).flatMap((_, i) => edgePath(points, i).points.slice(0, -1)), points.at(-1)!];
}

/** Without a little at both ends, which may lie exactly on another line. */
function shortened(path: Vec2[], by = 0.05): Vec2[] {
  const trim = (points: Vec2[]): Vec2[] => {
    let left = by;
    let i = 0;
    while (i < points.length - 2 && distance(points[i]!, points[i + 1]!) <= left) {
      left -= distance(points[i]!, points[i + 1]!);
      i += 1;
    }
    const [a, b] = [points[i]!, points[i + 1]!];
    const share = Math.min(left / (distance(a, b) || 1), 0.4);
    return [{ x: a.x + (b.x - a.x) * share, y: a.y + (b.y - a.y) * share }, ...points.slice(i + 1)];
  };
  return trim(trim(path).reverse()).reverse();
}

/** Whether two open lines cross, or one crosses itself. */
function crosses(one: Vec2[], two: Vec2[]): boolean {
  const same = one === two;
  return one.slice(1).some((b, i) => {
    const a = one[i]!;
    return two.slice(same ? i + 3 : 1).some((d, k) => {
      const c = two[same ? i + 2 + k : k]!;
      return side(a, b, c) * side(a, b, d) < 0 && side(c, d, a) * side(c, d, b) < 0;
    });
  });
}

function placeOnOutline(points: PatternPoint[], p: Vec2): OutlinePlace | null {
  let best: OutlinePlace | null = null;
  let nearest = CUT_REACH;
  points.forEach((_, edge) => {
    const path = edgePath(points, edge);
    const fraction = nearestFraction(path, p);
    const at = pointOn(path, fraction).point;
    if (distance(at, p) >= nearest) return;
    nearest = distance(at, p);
    best = { edge, t: paramAt(path, fraction), at };
  });
  const place = best as OutlinePlace | null;
  if (!place) return null;
  const ends = [place.edge, (place.edge + 1) % points.length].sort((a, b) => distance(points[a]!, place.at) - distance(points[b]!, place.at));
  const corner = ends[0]!;
  return distance(points[corner]!, place.at) < SAME_POINT ? { edge: corner, t: 0, at: points[corner]! } : place;
}

/** Where the cut starts and ends on the outline, or why the piece cannot be cut there. */
function cutEnds(panel: PatternPanel, line: InnerLine): [OutlinePlace, OutlinePlace] | CutProblem {
  const { points: outline } = panel;
  if (line.closed || line.points.length < 2) return 'ends';
  const start = placeOnOutline(outline, line.points[0]!);
  const end = placeOnOutline(outline, line.points.at(-1)!);
  if (!start || !end || distance(start.at, end.at) < SAME_POINT) return 'ends';

  const points = line.points.map((p) => ({ ...p }));
  Object.assign(points[0]!, { x: start.at.x, y: start.at.y });
  Object.assign(points.at(-1)!, { x: end.at.x, y: end.at.y });
  const cut = shortened(openPath(points));
  const border = linePolygon({ points: outline });
  if (!cut.every((p) => inPolygon(p, border)) || crosses(cut, cut) || crosses(cut, [...border, border[0]!])) return 'path';
  // Away from its ends it may not touch the outline either, which would leave a half hanging by a thread.
  if (touches(shortened(cut, 1), border, true, 0.1)) return 'path';

  for (const other of panel.lines ?? []) {
    if (other === line) continue;
    const path = other.closed ? linePolygon(other) : openPath(other.points);
    if (other.cut ? touches(cut, path, true) : crosses(cut, other.closed ? [...path, path[0]!] : shortened(path))) return 'blocked';
  }
  for (const [edge, { edge: marks }] of outline.entries()) {
    if (!marks?.darts?.length && !marks?.pleats?.length) continue;
    const path = edgePath(outline, edge);
    const cutsBetween = (from: number, to: number) => [start, end].some(({ edge: e, at }) => {
      const fraction = nearestFraction(path, at);
      return e === edge && fraction > from + 1e-6 && fraction < to - 1e-6;
    });
    for (const [index, dart] of (marks.darts ?? []).entries()) {
      const { from, to, start: a, tip, end: b } = dartShape(path, dart, index);
      if (cutsBetween(from, to) || crosses(cut, [a, tip, b])) return 'blocked';
    }
    if (pleatFolds(path, marks).some((fold) => cutsBetween(...pleatRoom(fold)))) return 'blocked';
  }

  // The outline from the start of the cut to its end, and back along the cut.
  const [from, to] = [start.edge + start.t, end.edge + end.t];
  const round = outline.flatMap((_, i) => {
    const { points: path } = edgePath(outline, i);
    return path.slice(0, -1).map((p, k) => ({ p, at: i + k / (path.length - 1) }));
  });
  const after = round.filter(({ at }) => at > from);
  const before = round.filter(({ at }) => at < to);
  const between = from < to ? after.filter(({ at }) => at < to) : [...after, ...before];
  const half = area([start.at, ...between.map(({ p }) => p), ...openPath(points).reverse()]);
  return Math.min(half, area(border) - half) > MIN_AREA ? [start, end] : 'path';
}

/** Null if the line can cut its piece in two. */
export function cutProblem(panel: PatternPanel, line: InnerLine): CutProblem | null {
  const ends = cutEnds(panel, line);
  return typeof ends === 'string' ? ends : null;
}

/** Divide a seam before edge `k` of its side A, at `share` of its length, which meets edge `m` of its side B. */
function divideSeam(seam: Seam, runs: Record<Side, number[]>, k: number, m: number, share: number, id: string): [Seam, Seam] {
  const partsA = [runs.A.slice(0, k), runs.A.slice(k)];
  const partsB = [runs.B.slice(0, m), runs.B.slice(m)];
  if (seam.reversed) partsB.reverse();
  const part = (i: 0 | 1): Seam => {
    const out: Seam = { ...seam, id: i === 0 ? seam.id : id };
    setSeamSide(out, 'A', partsA[i]!);
    setSeamSide(out, 'B', partsB[i]!);
    if (seam.zip) {
      const { from, opening } = seam.zip;
      const width = i === 0 ? share : 1 - share;
      const opensFirst = (from === 'start') === (i === 0);
      out.zip = { from, opening: Math.max(0, Math.min(1, (opensFirst ? opening : opening - (1 - width)) / width)) };
    }
    return out;
  };
  return [part(0), part(1)];
}

/** Outline points of one half: the outline between two corners, and back along the cut. */
function halfPoints(outline: PatternPoint[], from: number, to: number, cut: PatternPoint[], allowance: number | undefined): PatternPoint[] {
  const count = (to - from + outline.length) % outline.length;
  const kept = Array.from({ length: count + 1 }, (_, i) => ({ ...outline[(from + i) % outline.length]! }));
  const [first, last] = [kept[0]!, kept[count]!];
  const set = (point: PatternPoint, key: 'inHandle' | 'outHandle', handle: Vec2 | undefined) => {
    if (handle) point[key] = handle;
    else delete point[key];
    delete point.handleType;
  };
  set(first, 'inHandle', cut.at(-1)!.inHandle);
  set(last, 'outHandle', cut[0]!.outHandle);
  delete last.edge;
  const points = [...kept, ...cut.slice(1, -1).map((p) => ({ ...p }))];
  if (allowance !== undefined) for (const point of points.slice(count)) point.edge = { allowance };
  return points;
}

function backwards(points: PatternPoint[]): PatternPoint[] {
  return points
    .map(({ inHandle, outHandle, ...point }) => ({ ...point, ...(outHandle && { inHandle: outHandle }), ...(inHandle && { outHandle: inHandle }) }))
    .reverse();
}

const partName = (name: string, panels: PatternPanel[]): string => {
  const base = name.replace(/ part \d+$/, '');
  let part = 2;
  while (panels.some((panel) => panel.name === `${base} part ${part}`)) part += 1;
  return `${base} part ${part}`;
};

/**
 * Cut `panel` in two along one of its inner lines, and its linked mirrored piece too. The larger half keeps the id and
 * name. With `sew`, the halves are sewn together again along the cut. Nothing moves on the body. Returns the new pieces
 * and seams, or null if the line cannot cut the piece.
 */
export function cutPiece(
  { panels, seams }: { panels: PatternPanel[]; seams: Seam[] },
  panel: PatternPanel,
  line: InnerLine,
  sew: boolean,
  newId: (prefix: string) => string,
): { panels: PatternPanel[]; seams: Seam[] } | null {
  const ends = cutEnds(panel, line);
  if (typeof ends === 'string') return null;
  const twin = findTwin(panels, panel);
  const wholes = twin ? [panel, twin] : [panel];
  const wraps = wholes.map((whole) => wrapOf(bodyPiece(whole), seams));

  /** Add a point to an edge. The linked piece gets its points from `panel`, which has to keep its own. */
  const addPoint = (target: PatternPanel, edge: number, t: number): void => {
    const outer = target === twin && edge < target.points.length;
    const [on, at, param] = outer ? [panel, mirrorEdge(edge, target.points.length), 1 - t] : [target === twin ? panel : target, edge, t];
    seams = insertPoint({ panels, seams }, on, at, param) ?? seams;
  };

  // Both ends of the cut become points of the outline.
  const corners = ends.map(({ at }) => {
    const { edge, t } = placeOnOutline(panel.points, at)!;
    if (t > 0) addPoint(panel, edge, t);
    return panel.points[t > 0 ? edge + 1 : edge]!;
  }) as [PatternPoint, PatternPoint];

  // A seam that runs past the cut is divided there, and the other side gets a point where they meet.
  const find = (id: string) => panels.find((p) => p.id === id)!;
  const runOf = (seam: Seam, of: Side): number[] => edgeRun(find(seam[`panel${of}`]), seam[`edge${of}`], seam[`count${of}`]);
  /** The first edge after a corner of the cut, inside this side of a seam. */
  const cutIn = (seam: Seam, of: Side): number => {
    const piece = find(seam[`panel${of}`]);
    if (!wholes.includes(piece) || seam[`edge${of}`] >= piece.points.length) return 0;
    const at = corners.map((corner) => panel.points.indexOf(corner));
    const first = piece === twin ? at.map((i) => piece.points.length - 1 - i) : at;
    return Math.max(0, runOf(seam, of).findIndex((edge, i) => i > 0 && first.includes(edge)));
  };
  for (let i = 0; i < seams.length; ) {
    const of = (['A', 'B'] as const).find((s) => cutIn(seams[i]!, s) > 0);
    if (!of) {
      i += 1;
      continue;
    }
    const across: Side = of === 'A' ? 'B' : 'A';
    const other = find(seams[i]![`panel${across}`]);
    const share = runCorners(find(seams[i]![`panel${of}`]), runOf(seams[i]!, of))[cutIn(seams[i]!, of)]!;
    const meets = seams[i]!.reversed ? 1 - share : share;
    /** The inner corner of the other side that is nearest to the meeting place, and how far away it is (cm). */
    const nearest = (): { k: number; away: number } => {
      const run = runOf(seams[i]!, across);
      const length = run.reduce((sum, edge) => sum + pathOf(other, edge).length, 0);
      const gaps = runCorners(other, run).slice(1, -1).map((s) => Math.abs(s - meets) * length);
      const away = Math.min(...gaps);
      return { k: gaps.indexOf(away) + 1, away };
    };
    if (nearest().away > 0.05) {
      const place = placeOnRun(other, runOf(seams[i]!, across), meets);
      addPoint(other, place.edge, place.t);
    }
    const seam = seams[i]!;
    const runs = { A: runOf(seam, 'A'), B: runOf(seam, 'B') };
    const own = cutIn(seam, of);
    const [k, m] = of === 'A' ? [own, nearest().k] : [nearest().k, own];
    const parts = divideSeam(seam, runs, k, m, of === 'A' ? share : meets, newId('seam'));
    seams = [...seams.slice(0, i), ...parts, ...seams.slice(i + 1)];
  }

  // The first half has the outline from the end of the cut to its start, the second the rest.
  const count = panel.points.length;
  const [a, b] = corners.map((corner) => panel.points.indexOf(corner)) as [number, number];
  const outer = [(a - b + count) % count, (b - a + count) % count] as const; // edges that are not the cut
  const cut = line.points.map((p) => ({ ...p }));
  Object.assign(cut[0]!, { x: corners[0].x, y: corners[0].y });
  Object.assign(cut.at(-1)!, { x: corners[1].x, y: corners[1].y });
  const allowances = new Set(panel.points.map((p) => p.edge?.allowance));
  const allowance = allowances.size === 1 ? [...allowances][0] : undefined;
  const outlines = [halfPoints(panel.points, b, a, cut, allowance), halfPoints(panel.points, a, b, backwards(cut), allowance)];
  const polygons = outlines.map((points) => linePolygon({ points }));
  const kept = area(polygons[0]!) >= area(polygons[1]!) ? 0 : 1;

  const lines = (panel.lines ?? []).filter((other) => other !== line);
  const sides = lines.map((other) => {
    const path = openPath(other.points);
    return path.filter((p) => inPolygon(p, polygons[1]!)).length * 2 > path.length ? 1 : 0;
  });
  const firstEdge = (other: InnerLine): number =>
    panel.lines!.slice(0, panel.lines!.indexOf(other)).reduce((sum, l) => sum + l.points.length, count);
  const cutStart = firstEdge(line);

  /** The half that an edge of the whole piece is on, and its number there. */
  const locate = (edge: number): { half: 0 | 1; edge: number } => {
    if (edge < count) {
      const along = (edge - b + count) % count;
      return along < outer[0] ? { half: 0, edge: along } : { half: 1, edge: along - outer[0] };
    }
    if (edge >= cutStart && edge < cutStart + cut.length) return { half: 0, edge: outer[0] + edge - cutStart };
    const at = lines.findIndex((l) => edge >= firstEdge(l) && edge < firstEdge(l) + l.points.length);
    const half = sides[at]! as 0 | 1;
    const before = lines.slice(0, at).filter((_, i) => sides[i] === half).reduce((sum, l) => sum + l.points.length, 0);
    return { half, edge: outlines[half]!.length + before + edge - firstEdge(lines[at]!) };
  };

  const chord = { x: corners[1].x - corners[0].x, y: corners[1].y - corners[0].y };
  const apart = CUT_GAP / 2 / Math.hypot(chord.x, chord.y);
  const named = [...panels];
  const halvesOf = wholes.map((whole, w) => {
    const move = w === 0
      ? { x: chord.y * apart, y: -chord.x * apart }
      : turnPoints([{ x: -chord.y * apart, y: -chord.x * apart }], panel.mirrorTurn ?? 0)[0]!;
    return ([0, 1] as const).map((half): PatternPanel => {
      const sign = half === 0 ? -1 : 1;
      const out: PatternPanel = {
        ...whole,
        points: outlines[half]!,
        canvasOffset: { x: whole.canvasOffset.x + sign * move.x, y: whole.canvasOffset.y + sign * move.y },
        placement: { ...whole.placement, position: { ...whole.placement.position } },
      };
      if (wraps[w]!.radius > 0) out.placement.wrap = { whole: whole.id, ...wraps[w]! };
      if (!startsFlat(bodyPiece(whole), seams)) delete out.placement.flat;
      if (half !== kept) {
        out.id = newId('panel');
        out.name = partName(whole.name, named);
        named.push(out);
      }
      return out;
    });
  });
  halvesOf[0]!.forEach((out, half) => {
    setLines(out, lines.filter((_, i) => sides[i] === half));
    if (panel.pinnedEdges) {
      out.pinnedEdges = panel.pinnedEdges.map(locate).filter((l) => l.half === half).map((l) => l.edge);
    }
    const linked = halvesOf[1]?.[half];
    if (!linked) return;
    out.mirrorId = linked.id;
    linked.mirrorId = out.id;
    syncTwin(out, linked);
  });
  halvesOf.forEach((halves, w) => {
    const second = linePolygon({ points: halves[1]!.points });
    halves.forEach((out, half) => {
      setButtons(out, wholes[w]!.buttons?.filter(({ at }) => (inPolygon(at, second) ? 1 : 0) === half));
    });
  });

  const moved = seams.map((old): Seam => {
    const seam = { ...old };
    for (const of of ['A', 'B'] as const) {
      const w = wholes.findIndex((whole) => whole.id === old[`panel${of}`]);
      if (w < 0) continue;
      const [first, length] = [old[`edge${of}`], old[`count${of}`]];
      const to = locate(w === 0 ? first : mirrorRun(first, length, count));
      const target = halvesOf[w]![to.half]!;
      seam[`panel${of}`] = target.id;
      seam[`edge${of}`] = w === 0 ? to.edge : mirrorRun(to.edge, length, target.points.length);
      // Inner lines run the same way on both linked pieces, but outlines do not.
      if (w === 1 && first >= count && to.edge < target.points.length) {
        seam.reversed = !seam.reversed;
        if (of === 'A' && seam.zip) seam.zip = { ...seam.zip, from: seam.zip.from === 'start' ? 'end' : 'start' };
      }
    }
    return seam;
  });
  if (sew) {
    halvesOf.forEach((halves, w) => {
      const seam: Seam = { id: newId('seam'), panelA: halves[0]!.id, edgeA: 0, panelB: halves[1]!.id, edgeB: 0, reversed: true };
      for (const [half, of] of (['A', 'B'] as const).entries()) {
        const { points } = halves[half]!;
        const run = Array.from({ length: cut.length - 1 }, (_, i) => outer[half]! + i);
        setSeamSide(seam, of, w === 0 ? run : [mirrorRun(run[0]!, run.length, points.length), ...run.slice(1)]);
      }
      moved.push(seam);
    });
  }
  return {
    panels: panels.flatMap((p) => {
      const halves = halvesOf[wholes.indexOf(p)];
      return halves ? [halves[kept]!, halves[1 - kept]!] : [p];
    }),
    seams: moved,
  };
}
