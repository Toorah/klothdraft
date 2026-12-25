// Ties: narrow pieces sewn onto a garment by one end. Two of them are held together by a pair of knots, see closures.ts.
import type { PatternPanel, Seam, Vec2 } from '../types';
import { inPolygon, linePolygon } from './holes';
import { allPoints, edgeEnd, placeOf, setLines } from './innerLines';
import { edgePath, fractionAt, pointOn, setGrain } from './marks';
import { findTwin, syncTwin } from './mirrorLink';
import { placeOnLines } from './patch';
import { seamEdges } from './seamRuns';
import { polygonCentroid } from './curve';
import { recenterPanel } from './turn';

/** Size of a new tie, and how far from the edge its end is sewn on (cm). */
export const NEW_TIE = { width: 2.5, length: 30, inset: 1 };
/** An inner line up to this long (cm) that nothing is sewn to is where a tie goes, as wide as the line. */
const WIDEST = 6;

interface TieSpot {
  /** The line the end of the tie is sewn to. */
  line: [Vec2, Vec2];
  /** Number of the inner line edge that is this line already. */
  edge?: number;
  /** Which way the tie runs from there. */
  away: Vec2;
}

/**
 * Where a tie goes that is added at curve parameter `t` of an edge: off the piece at a free edge, and over it at a sewn
 * edge or an inner line. Null on a cut line, and where the piece has no room for the end of the tie.
 */
export function tieSpot(panel: PatternPanel, seams: Seam[], edge: number, t: number): TieSpot | null {
  const place = placeOf(panel, edge);
  const end = edgeEnd(panel, edge);
  if (!place || end === null || place.line?.cut) return null;
  const path = edgePath(allPoints(panel), edge, end);
  const sewn = seams.some((seam) => seamEdges(seam, panel).includes(edge));
  const { point: middle, inward } = pointOn(path, 0.5);
  const center = polygonCentroid(linePolygon(panel));
  const side = place.line && (center.x - middle.x) * inward.x + (center.y - middle.y) * inward.y < 0 ? -1 : 1;
  const over = ({ x, y }: Vec2): Vec2 => ({ x: x * side, y: y * side });
  if (place.line && !sewn && path.length <= WIDEST) {
    return { line: [path.points[0]!, path.points.at(-1)!], edge, away: over(inward) };
  }

  const outline = linePolygon(panel);
  const chosen = fractionAt(path, t);
  const half = NEW_TIE.width / 2;
  // Beside a corner, the nearest place where the whole end is on the cloth.
  const fractions = Array.from({ length: 101 }, (_, i) => i / 100).sort((a, b) => Math.abs(a - chosen) - Math.abs(b - chosen));
  for (const at of [chosen, ...fractions]) {
    const { point, inward: normal } = pointOn(path, at);
    const into = over(normal);
    const along = { x: normal.y, y: -normal.x };
    const on = (distance: number): Vec2 => ({
      x: point.x + into.x * NEW_TIE.inset + along.x * distance,
      y: point.y + into.y * NEW_TIE.inset + along.y * distance,
    });
    if (![on(-half - 0.3), on(half + 0.3)].every((p) => inPolygon(p, outline))) continue;
    const off = !place.line && !sewn;
    return { line: [on(-half), on(half)], away: off ? { x: -into.x, y: -into.y } : into };
  }
  return null;
}

/** Add a tie at an edge, with the line on `panel` that it is sewn to. Null if it cannot go there. */
export function addTie(
  { panels, seams }: { panels: PatternPanel[]; seams: Seam[] },
  panel: PatternPanel,
  edge: number,
  t: number,
  newId: (prefix: string) => string,
): { panels: PatternPanel[]; seams: Seam[]; tie: PatternPanel } | null {
  const spot = tieSpot(panel, seams, edge, t);
  if (!spot) return null;
  const { line: [a, b], away } = spot;
  let sewnTo = spot.edge;
  if (sewnTo === undefined) {
    sewnTo = allPoints(panel).length;
    setLines(panel, [...(panel.lines ?? []), { points: [{ ...a }, { ...b }] }]);
    const twin = findTwin(panels, panel);
    if (twin) syncTwin(panel, twin);
  }

  // Counter-clockwise, starting with the sewn end.
  const reversed = (b.x - a.x) * away.y - (b.y - a.y) * away.x < 0;
  const [from, to] = reversed ? [b, a] : [a, b];
  const tip = ({ x, y }: Vec2): Vec2 => ({ x: x + away.x * NEW_TIE.length, y: y + away.y * NEW_TIE.length });
  const names = new Set(panels.map((p) => p.name));
  let number = 1;
  while (names.has(`Tie ${number}`)) number += 1;
  const right = Math.max(...panels.flatMap((p) => p.points.map((q) => q.x + p.canvasOffset.x)));
  const tie: PatternPanel = {
    id: newId('panel'),
    name: `Tie ${number}`,
    points: [{ ...from }, { ...to }, tip(to), tip(from)],
    fabricId: panel.fabricId,
    canvasOffset: { ...panel.canvasOffset },
    placement: { ...panel.placement, position: { ...panel.placement.position } },
  };
  setGrain(tie, Math.atan2(away.y, away.x));
  recenterPanel(tie, polygonCentroid(tie.points));
  // Beside all other pieces, at the height where it is sewn on.
  tie.canvasOffset.x = Math.round((right + 5 - Math.min(...tie.points.map((p) => p.x))) * 10) / 10;

  const seam: Seam = { id: newId('seam'), panelA: tie.id, edgeA: 0, panelB: panel.id, edgeB: sewnTo, reversed };
  const all = [...seams, seam];
  const placed = placeOnLines([...panels, tie], all, tie.id);
  return { panels: placed, seams: all, tie };
}
