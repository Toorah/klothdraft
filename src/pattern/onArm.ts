// Puts a piece around an arm of the mannequin, for sleeves.
import type { ArmBend, PanelPlacement, PatternPanel } from '../types';
import { edgePath } from './marks';
import { movePlacement, type Mat3, type Triple } from './placement';
import { tubeRadius } from './triangulate';
import { bodyOutline } from './turn';

/** The joints of an arm, from the shoulder to the wrist (m). */
export type Arm = readonly [shoulder: Triple, elbow: Triple, wrist: Triple];

const sub = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Triple, d: Triple, t: number): Triple => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const unit = (a: Triple): Triple => along([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));

/** From the wrist to the fingertips of the left hand, which hang down a little, and the room that the hand needs (m). */
const HAND: Triple = [0.03, -0.095, 0.115];
const HAND_RADIUS = 0.085;

/**
 * The placement of a piece with its top at the shoulder and its middle on the outside, so that its sides meet under the
 * arm. It follows the elbow and the wrist; a straight sleeve would leave the forearm and the hand outside.
 */
export function armPlacement(panel: PatternPanel, zone: 'left-arm' | 'right-arm', arm: Arm): PanelPlacement {
  const outline = bodyOutline(panel);
  const points = outline.flatMap((_, i) => edgePath(outline, i).points);
  const top = Math.max(...points.map((p) => p.y)) * 0.01;
  const radius = tubeRadius(Math.max(...points.map((p) => Math.abs(p.x))) * 0.01);

  const [shoulder, elbow, wrist] = arm;
  const outward = zone === 'left-arm' ? 1 : -1;
  const up = unit(sub(shoulder, elbow));
  const side: Triple = [outward, 0, 0];
  const out = unit(along(side, up, -dot(side, up)));
  const across: Triple = [up[1] * out[2] - up[2] * out[1], up[2] * out[0] - up[0] * out[2], up[0] * out[1] - up[1] * out[0]];
  const rotation: Mat3 = [across[0], up[0], out[0], across[1], up[1], out[1], across[2], up[2], out[2]];

  const bend = (at: number, towards: Triple, least: number): ArmBend => {
    const d = unit(towards);
    return { at, down: { x: dot(d, across), y: dot(d, up), z: dot(d, out) }, radius: least };
  };
  const elbowAt = top - Math.hypot(...sub(shoulder, elbow));
  const wristAt = elbowAt - Math.hypot(...sub(elbow, wrist));
  const bends = [
    bend(elbowAt, sub(wrist, elbow), 0),
    bend(wristAt, [outward * HAND[0], HAND[1], HAND[2]], HAND_RADIUS),
  ];

  const { shift } = panel.placement;
  const flat: PanelPlacement = { zone, position: { x: 0, y: 0, z: 0 }, rotationY: 0, curvature: radius, bends, ...(shift && { shift }) };
  const offset = along(along(shoulder, out, radius), up, -top);
  return movePlacement(flat, { rotation, pivot: [0, 0, 0], offset });
}
