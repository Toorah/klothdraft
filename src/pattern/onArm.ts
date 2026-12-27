// Puts a piece around an arm of the mannequin, for sleeves; onLeg.ts uses the same for legs.
import type { ArmBend, PanelPlacement, PatternPanel, PlacementZone, Vec2 } from '../types';
import { edgePath } from './marks';
import { movePlacement, type Mat3, type Triple } from './placement';
import { foldPleats } from './pleats';
import { tubeRadius } from './triangulate';
import { bodyOutline, bodyPiece } from './turn';

/** The joints of an arm, from the shoulder to the wrist (m). */
export type Arm = readonly [shoulder: Triple, elbow: Triple, wrist: Triple];

const sub = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Triple, d: Triple, t: number): Triple => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const unit = (a: Triple): Triple => along([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));

/** From the wrist to the fingertips of the left hand, which hang down a little, and the room that the hand needs (m). */
const HAND: Triple = [0.03, -0.095, 0.115];
const HAND_RADIUS = 0.095;

/** The outline of a piece as it is put on the body, as points along its edges (cm). */
export function outlinePoints(panel: PatternPanel): Vec2[] {
  const outline = bodyOutline(panel);
  return outline.flatMap((_, i) => edgePath(outline, i).points);
}

/** How far a piece reaches to the side of its middle once its pleats are folded (cm), by side: -1 or 1. */
export function reachTo(panel: PatternPanel, side: number): number {
  return Math.max(...outlinePoints(panel).map(foldPleats(bodyPiece(panel))).map((p) => side * p.x));
}

/** What a sleeve follows from the wrist on. */
export function handOf(zone: 'left-arm' | 'right-arm'): { towards: Triple; radius: number } {
  return { towards: [zone === 'left-arm' ? HAND[0] : -HAND[0], HAND[1], HAND[2]], radius: HAND_RADIUS };
}

/**
 * The placement of a piece with its top at the shoulder and its middle on the outside, so that its sides meet under the
 * arm. It follows the elbow and the wrist; a straight sleeve would leave the forearm and the hand outside.
 */
export function armPlacement(panel: PatternPanel, zone: 'left-arm' | 'right-arm', arm: Arm): PanelPlacement {
  const top = Math.max(...outlinePoints(panel).map((p) => p.y)) * 0.01;
  return aroundLimb(panel, zone, arm, top, handOf(zone));
}

/**
 * Puts height `level` (m) of a piece at the first joint of an arm or a leg, with its middle on the outside. It follows
 * the second joint, and from the third one it goes along `end`, if given.
 */
export function aroundLimb(
  panel: PatternPanel,
  zone: PlacementZone,
  [first, second, third]: readonly [Triple, Triple, Triple],
  level: number,
  end?: { towards: Triple; radius: number },
  radius = tubeRadius(Math.max(reachTo(panel, 1), reachTo(panel, -1)) * 0.01),
): PanelPlacement {
  const outward = zone.startsWith('left') ? 1 : -1;
  const up = unit(sub(first, second));
  const side: Triple = [outward, 0, 0];
  const out = unit(along(side, up, -dot(side, up)));
  const across: Triple = [up[1] * out[2] - up[2] * out[1], up[2] * out[0] - up[0] * out[2], up[0] * out[1] - up[1] * out[0]];
  const rotation: Mat3 = [across[0], up[0], out[0], across[1], up[1], out[1], across[2], up[2], out[2]];

  const bend = (at: number, towards: Triple, least: number): ArmBend => {
    const d = unit(towards);
    return { at, down: { x: dot(d, across), y: dot(d, up), z: dot(d, out) }, radius: least };
  };
  const secondAt = level - Math.hypot(...sub(first, second));
  const thirdAt = secondAt - Math.hypot(...sub(second, third));
  const bends = [bend(secondAt, sub(third, second), 0)];
  if (end) bends.push(bend(thirdAt, end.towards, end.radius));

  const { shift } = panel.placement;
  const flat: PanelPlacement = { zone, position: { x: 0, y: 0, z: 0 }, rotationY: 0, curvature: radius, bends, ...(shift && { shift }) };
  const offset = along(along(first, out, radius), up, -level);
  return movePlacement(flat, { rotation, pivot: [0, 0, 0], offset });
}
