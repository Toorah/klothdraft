// Puts a piece on a leg of the mannequin, for trousers: around the leg, or in front of or behind it.
import type { GarmentProject, PanelPlacement, PatternPanel, Seam, Vec2 } from '../types';
import { edgePath } from './marks';
import { aroundLimb, outlinePoints, reachTo } from './onArm';
import type { Triple } from './placement';
import { canRollUp, startRadius } from './triangulate';
import { bodyOutline } from './turn';

/** The joints of a leg, from the middle of the thigh at the height of the crotch to the ankle (m). */
export type Leg = readonly [thigh: Triple, knee: Triple, ankle: Triple];
type LegZone = 'left-leg' | 'right-leg';

/** How far the crotch of the trousers starts below that of the body, and the ankle joint is above the longest hem (m). */
const CROTCH_ROOM = 0.02;
const HEM = 0.05;
/** Where a piece in front of or behind the leg starts: how far from its middle, how curved, and how far from the other leg (m). */
const DISTANCE = 0.15;
const CURVATURE = 0.12;
const APART = 0.01;
/** A crotch point is a corner of less than this angle (radians), at least this far from the top and the bottom (cm). */
const CROTCH_ANGLE = (125 * Math.PI) / 180;
const [BELOW_TOP, ABOVE_BOTTOM] = [10, 2];

/** The points (cm) where the inside leg meets the crotch curve: the outermost sharp corner on each side, if there is one. */
export function crotchPoints(panel: PatternPanel): Vec2[] {
  const outline = bodyOutline(panel);
  const ys = outlinePoints(panel).map((p) => p.y);
  const [top, bottom] = [Math.max(...ys), Math.min(...ys)];
  const middle = outline.reduce((sum, p) => sum + p.x, 0) / outline.length;
  const corners = outline.filter((p, i) => {
    if (p.y > top - BELOW_TOP || p.y < bottom + ABOVE_BOTTOM) return false;
    const before = edgePath(outline, (i + outline.length - 1) % outline.length).points.at(-2)!;
    const after = edgePath(outline, i).points[1]!;
    const [a, b] = [{ x: before.x - p.x, y: before.y - p.y }, { x: after.x - p.x, y: after.y - p.y }];
    // Outlines run counter-clockwise, so this is the angle inside the piece.
    const inside = Math.atan2(b.x * a.y - b.y * a.x, a.x * b.x + a.y * b.y);
    return inside > 0 && inside < CROTCH_ANGLE;
  });
  return [-1, 1].flatMap((side) => {
    const [outermost] = corners.filter((p) => (p.x - middle) * side > 0).sort((p, q) => (q.x - p.x) * side);
    return outermost ? [outermost] : [];
  });
}

/** The piece with its middle over (0, 0) from side to side, which it is wrapped around; a cut or edited piece can be off. */
function centred(panel: PatternPanel): PatternPanel {
  const xs = outlinePoints(panel).map((p) => p.x);
  const middle = (Math.min(...xs) + Math.max(...xs)) / 2;
  if (Math.abs(middle) < 0.1) return panel;
  const { x, y } = panel.placement.shift ?? { x: 0, y: 0 };
  return { ...panel, placement: { ...panel.placement, shift: { x: x - middle, y } } };
}

const facing = ({ rotationY }: PanelPlacement) => Math.cos(rotationY);

/** Behind the leg: a piece that was on the back, or one as long as a piece that is already in front of that leg. */
function goesBehind(panel: PatternPanel, zone: LegZone, panels: PatternPanel[]): boolean {
  const { placement } = panel;
  if (placement.zone === 'back' || (placement.zone.endsWith('-leg') && facing(placement) < -0.5)) return true;
  const length = (piece: PatternPanel) => {
    const ys = outlinePoints(piece).map((p) => p.y);
    return Math.max(...ys) - Math.min(...ys);
  };
  return panels.some(
    (other) => other !== panel && other.placement.zone === zone && facing(other.placement) > 0.5 && length(panel) > length(other) / 2,
  );
}

/** The joints that trousers follow, from where their crotch starts. */
export const trouserLeg = ([thigh, knee, ankle]: Leg): Leg => [[thigh[0], thigh[1] - CROTCH_ROOM, thigh[2]], knee, ankle];

/** The height (m) in pieces of one trouser leg that goes to the crotch of the body, see legPlacement. */
export function crotchLevel(panels: PatternPanel[], leg: Leg): number {
  const [start, , ankle] = trouserLeg(leg);
  const crotch = panels.flatMap(crotchPoints).map((p) => p.y * 0.01);
  if (crotch.length > 0) return Math.max(...crotch);
  const ys = panels.flatMap(outlinePoints).map((p) => p.y * 0.01);
  return Math.min(Math.max(...ys), Math.min(...ys) + start[1] - ankle[1] + HEM);
}

/** How far forward (m) a piece in front of the leg (1) or behind it (-1) starts. */
export const legDepth = ([thigh]: Leg, front: number): number => thigh[2] + front * DISTANCE;

/**
 * The placement of a piece with its crotch point at the crotch of the body; without one its top is there, or higher if
 * it would reach the floor. A piece that is sewn to itself or has two crotch points goes around the leg.
 */
export function legPlacement(source: PatternPanel, zone: LegZone, leg: Leg, { panels, seams }: Pick<GarmentProject, 'panels' | 'seams'>): PanelPlacement {
  const panel = centred(source);
  const [start, knee, ankle] = trouserLeg(leg);
  const level = crotchLevel([panel], leg);
  if (crotchPoints(panel).length === 2 || canRollUp(panel, seams)) return aroundLimb(panel, zone, [start, knee, ankle], level);

  const front = goesBehind(source, zone, panels) ? -1 : 1;
  const { shift, flat } = panel.placement;
  const placement: PanelPlacement = {
    zone,
    position: { x: 0, y: start[1] - level, z: legDepth(leg, front) },
    rotationY: front > 0 ? 0 : Math.PI,
    curvature: CURVATURE,
    ...(shift && { shift }),
    ...(flat && { flat }),
  };
  keepLegsApart({ ...panel, placement }, seams, leg);
  return placement;
}

/**
 * Moves a piece in front of or behind a leg sideways: in line with the leg, or further out so that a wide one does not
 * start in those of the other leg. Without its curve it is wider. A piece that was placed by hand stays.
 */
export function keepLegsApart(panel: PatternPanel, seams: Seam[], [thigh]: Leg): void {
  const { placement } = panel;
  if (placement.moved) return;
  const outward = placement.zone === 'left-leg' ? 1 : -1;
  const front = Math.sign(facing(placement));
  const inner = reachTo(panel, -outward * front) * 0.01;
  const radius = startRadius(panel, seams, Math.max(reachTo(panel, 1), reachTo(panel, -1)) * 0.01);
  const reach = radius > 0 && !placement.flat ? radius * Math.sin(Math.min(inner / radius, Math.PI / 2)) : inner;
  placement.position.x = outward * Math.max(Math.abs(thigh[0]), reach + APART);
}
