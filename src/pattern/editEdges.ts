// Changes to the points of a piece, with the seams that follow from them.
import type { PatternPanel, PatternPoint, Seam } from '../types';
import { edgeCurve } from './curve';
import { allPoints, edgeEnd, placeOf } from './innerLines';
import { edgePath, fractionAt, splitMarks } from './marks';
import { findTwin, mirrorEdge, syncTwin } from './mirrorLink';
import { releaseSymmetric } from './pointType';
import { edgeRun, setSeamSide } from './seamRuns';

/**
 * Renumber seams and pins after points were added to or removed from `panel`, which had `oldCount` outline points.
 * `map` gives the new numbers of an old edge: none if it is gone, several if it was split. A seam that loses all
 * edges of a side goes. A linked twin has the same edges in mirrored order, so its seams follow along.
 * `before` is the piece as it was. Returns the new seams.
 */
export function remapEdges(
  { panels, seams }: { panels: PatternPanel[]; seams: Seam[] },
  panel: PatternPanel,
  before: PatternPanel,
  map: (edge: number) => number[],
): Seam[] {
  const twinId = findTwin(panels, panel)?.id;
  const [oldCount, newCount] = [before.points.length, panel.points.length];
  const remap = (panelId: string, first: number, count = 1): number[] | null => {
    if (panelId === panel.id) return edgeRun(before, first, count).flatMap(map);
    if (panelId !== twinId) return null;
    // The twin's rows run the other way round, except on inner lines.
    if (first >= oldCount) return edgeRun(before, first, count).flatMap(map);
    return Array.from({ length: Math.min(count, oldCount) }, (_, i) => mirrorEdge((first + i) % oldCount, oldCount))
      .flatMap((edge) => map(edge).reverse())
      .map((edge) => mirrorEdge(edge, newCount));
  };
  if (panel.pinnedEdges) panel.pinnedEdges = panel.pinnedEdges.flatMap(map);
  return seams.flatMap((old) => {
    const seam = { ...old };
    for (const side of ['A', 'B'] as const) {
      const run = remap(seam[`panel${side}`], seam[`edge${side}`], seam[`count${side}`]);
      if (run?.length === 0) return [];
      if (run) setSeamSide(seam, side, run);
    }
    return [seam];
  });
}

/** What `remapEdges` needs to know of a piece before its points change. */
export function rememberPoints(panel: PatternPanel): PatternPanel {
  return { ...panel, points: [...panel.points], lines: panel.lines?.map((line) => ({ ...line, points: [...line.points] })) };
}

/**
 * Add a point on an edge at curve parameter `t`. The shape and the marks stay as they are, seams cover both halves, and
 * a linked twin follows. Returns the new seams, or null if there is no such edge.
 */
export function insertPoint(
  project: { panels: PatternPanel[]; seams: Seam[] },
  panel: PatternPanel,
  edge: number,
  t: number,
): Seam[] | null {
  const place = placeOf(panel, edge);
  const end = edgeEnd(panel, edge);
  if (!place || end === null) return null;
  const before = rememberPoints(panel);
  const [a, b] = [allPoints(panel)[edge]!, allPoints(panel)[end]!];
  const at = Math.min(0.999, Math.max(0.001, t));
  const { p0, c1, c2, p1, curved } = edgeCurve(a, b);
  const mix = (p: { x: number; y: number }, q: { x: number; y: number }) => ({ x: p.x + (q.x - p.x) * at, y: p.y + (q.y - p.y) * at });
  const [q0, q1, q2] = [mix(p0, c1), mix(c1, c2), mix(c2, p1)];
  const [r0, r1] = [mix(q0, q1), mix(q1, q2)];
  const point: PatternPoint = mix(r0, r1);
  if (a.edge) {
    const path = edgePath(allPoints(panel), edge, end);
    [a.edge, point.edge] = splitMarks(a.edge, fractionAt(path, at), path.length);
  }
  if (curved) {
    a.outHandle = { x: q0.x - p0.x, y: q0.y - p0.y };
    b.inHandle = { x: q2.x - p1.x, y: q2.y - p1.y };
    point.inHandle = { x: r0.x - point.x, y: r0.y - point.y };
    point.outHandle = { x: r1.x - point.x, y: r1.y - point.y };
    point.handleType = 'smooth';
    releaseSymmetric(a);
    releaseSymmetric(b);
  }
  place.points.splice(place.index + 1, 0, point);

  const seams = remapEdges(project, panel, before, (e) => (e < edge ? [e] : e > edge ? [e + 1] : [e, e + 1]));
  const twin = findTwin(project.panels, panel);
  if (twin) syncTwin(panel, twin);
  return seams;
}
