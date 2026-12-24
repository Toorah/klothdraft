// Puts a piece around an arm of the mannequin, for sleeves.
import type { PanelPlacement, PatternPanel } from '../types';
import { edgePath } from './marks';
import { movePlacement, type Mat3, type Triple } from './placement';
import { tubeRadius } from './triangulate';
import { bodyOutline } from './turn';

/** The joints of an arm, from the shoulder to the hand (m). */
export type Arm = readonly [shoulder: Triple, elbow: Triple, wrist: Triple];

const sub = (a: Triple, b: Triple): Triple => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const along = (a: Triple, d: Triple, t: number): Triple => [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t];
const unit = (a: Triple): Triple => along([0, 0, 0], a, 1 / (Math.hypot(...a) || 1));

/** The point of the arm that is `length` away from the shoulder, along the bones. */
function pointOnArm([shoulder, elbow, wrist]: Arm, length: number): Triple {
  const upper = sub(elbow, shoulder);
  const upperLength = Math.hypot(...upper);
  if (length <= upperLength) return along(shoulder, unit(upper), Math.max(length, 0.01));
  const lower = sub(wrist, elbow);
  return along(elbow, unit(lower), Math.min(length - upperLength, Math.hypot(...lower)));
}

/** The placement of a piece with its top at the shoulder and its middle on the outside, so that its sides meet under the arm. */
export function armPlacement(panel: PatternPanel, zone: 'left-arm' | 'right-arm', arm: Arm): PanelPlacement {
  const outline = bodyOutline(panel);
  const points = outline.flatMap((_, i) => edgePath(outline, i).points);
  const top = Math.max(...points.map((p) => p.y)) * 0.01;
  const bottom = Math.min(...points.map((p) => p.y)) * 0.01;
  const radius = tubeRadius(Math.max(...points.map((p) => Math.abs(p.x))) * 0.01);

  const [shoulder, elbow] = arm;
  const up = unit(sub(shoulder, pointOnArm(arm, top - bottom)));
  const side: Triple = [zone === 'left-arm' ? 1 : -1, 0, 0];
  const out = unit(along(side, up, -dot(side, up)));
  const across: Triple = [up[1] * out[2] - up[2] * out[1], up[2] * out[0] - up[0] * out[2], up[0] * out[1] - up[1] * out[0]];
  const rotation: Mat3 = [across[0], up[0], out[0], across[1], up[1], out[1], across[2], up[2], out[2]];

  // The arm is bent, so the axis of a long sleeve passes the elbow. Move it most of the way there: the elbow is held
  // inside the sleeve by nothing but the cloth, while the shoulder is at its open end.
  const reach = sub(elbow, shoulder);
  const isLong = top - bottom > Math.hypot(...reach);
  const toElbow = along(reach, up, -dot(reach, up));
  const start = along(shoulder, toElbow, isLong ? 0.6 : 0);

  const { shift } = panel.placement;
  const flat: PanelPlacement = { zone, position: { x: 0, y: 0, z: 0 }, rotationY: 0, curvature: radius, ...(shift && { shift }) };
  const offset = along(along(start, out, radius), up, -top);
  return movePlacement(flat, { rotation, pivot: [0, 0, 0], offset });
}
