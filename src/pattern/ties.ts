// Ties: narrow pieces sewn onto a garment by one end, either flat strips or round cords. Two of them are held together by a pair of knots, see closures.ts.
import type { PatternPanel, PatternPoint, Seam, Vec2 } from '../types';
import { CORD_KNOT_SIZE, fastenings, KNOT_SIZE } from './closures';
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
/** Thickness of a new round cord, and the limits for it (cm). */
export const CORD = { width: 0.5, min: 0.2, max: 2 };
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

/** The short edges of a strip with four straight sides and its width (cm), or null for any other piece. */
export function stripOf({ points, lines }: PatternPanel): { ends: [number, number]; width: number } | null {
  if (points.length !== 4 || lines || points.some((p) => p.inHandle || p.outHandle)) return null;
  const lengths = points.map((p, i) => Math.hypot(points[(i + 1) % 4]!.x - p.x, points[(i + 1) % 4]!.y - p.y));
  const [even, odd] = [(lengths[0]! + lengths[2]!) / 2, (lengths[1]! + lengths[3]!) / 2];
  if (Math.max(even, odd) < 4 * Math.min(even, odd)) return null;
  return even < odd ? { ends: [0, 2], width: even } : { ends: [1, 3], width: odd };
}

/** Whether the piece is a round cord. One that got another shape is flat again. */
export function isCord(panel: PatternPanel): boolean {
  return !!panel.cord && stripOf(panel) !== null;
}

/** Make a tie wider or narrower around its middle, with the knots on it and the lines its ends are sewn to. */
export function setTieWidth({ panels, seams }: { panels: PatternPanel[]; seams: Seam[] }, tie: PatternPanel, width: number): void {
  const strip = stripOf(tie);
  if (!strip) return;
  const ratio = width / strip.width;
  const squeeze = (points: PatternPoint[], a: number, b: number, by: number) => {
    const [p, q] = [points[a]!, points[b]!];
    const middle = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    for (const i of [a, b]) {
      const { x, y } = points[i]!;
      points[i] = { ...points[i]!, x: middle.x + (x - middle.x) * by, y: middle.y + (y - middle.y) * by };
    }
    return middle;
  };
  const [from, to] = strip.ends.map((edge) => squeeze(tie.points, edge, (edge + 1) % 4, ratio)) as [Vec2, Vec2];
  const length = Math.hypot(to.x - from.x, to.y - from.y);
  const along = { x: (to.x - from.x) / length, y: (to.y - from.y) / length };
  for (const button of tie.buttons ?? []) {
    const { x, y } = button.at;
    const off = (along.x * (y - from.y) - along.y * (x - from.x)) * (ratio - 1);
    button.at = { ...button.at, x: x - along.y * off, y: y + along.x * off };
  }
  for (const seam of seams) {
    const isA = seam.panelA === tie.id;
    if (!isA && seam.panelB !== tie.id) continue;
    if (!strip.ends.includes(isA ? seam.edgeA : seam.edgeB)) continue;
    const base = panels.find((p) => p.id === (isA ? seam.panelB : seam.panelA));
    const place = base && placeOf(base, isA ? seam.edgeB : seam.edgeA);
    // Only a line that is there for this tie
    if (!base || base === tie || place?.line?.points.length !== 2) continue;
    const [a, b] = place.points as [PatternPoint, PatternPoint];
    squeeze(place.points, 0, 1, width / (Math.hypot(b.x - a.x, b.y - a.y) || width));
    const twin = findTwin(panels, base);
    if (twin) syncTwin(base, twin);
  }
}

/** The piece and the one linked to it as its mirror image, if any. */
export function withTwin(panels: PatternPanel[], panel: PatternPanel): PatternPanel[] {
  const twin = findTwin(panels, panel);
  return twin ? [panel, twin] : [panel];
}

/** Turn a flat tie into a round cord or back, with the usual width of that and knots to match. */
export function setCord(project: { panels: PatternPanel[]; seams: Seam[] }, tie: PatternPanel, round: boolean): void {
  const ties = withTwin(project.panels, tie);
  for (const piece of ties) {
    if (round) piece.cord = true;
    else delete piece.cord;
    setTieWidth(project, piece, round ? CORD.width : NEW_TIE.width);
  }
  for (const { button, hole } of fastenings(project.panels)) {
    if (button.kind === 'knot' && ties.some(({ buttons }) => buttons?.some((b) => b === button || b === hole))) button.size = hole.size = knotSize([tie]);
  }
}

/** Width of a new knot in these ties. */
export function knotSize(ties: PatternPanel[]): number {
  return ties.some(isCord) ? CORD_KNOT_SIZE : KNOT_SIZE;
}

/** Whether the piece is a strip that hangs on one of its short ends. */
export function isTie(panel: PatternPanel, seams: Seam[]): boolean {
  const strip = stripOf(panel);
  return !!strip && seams.some((seam) => seamEdges(seam, panel).some((edge) => strip.ends.includes(edge)));
}
