// How the two curve handles of an outline point move together.
import type { PatternPoint, Vec2 } from '../types';

/** corner: no handles; free: independent; smooth: in one line; symmetric: in one line and equally long. */
export type PointType = 'corner' | 'free' | 'smooth' | 'symmetric';

/** Handle length of a new curve, as a share of the distance to the neighbouring point. */
const NEW_HANDLE = 0.28;
const MIN_LENGTH = 1e-3; // cm
/** Handles within 1 degree of one line count as smooth. */
const ALIGNED = Math.cos(Math.PI / 180);

const length = (v: Vec2 | undefined): number => (v ? Math.hypot(v.x, v.y) : 0);

export function pointType(point: PatternPoint): PointType {
  if (!point.inHandle && !point.outHandle) return 'corner';
  return point.handleType ?? 'free';
}

/** Change the type of a point, keeping as much of its present curve as the type allows. */
export function setPointType(points: PatternPoint[], index: number, type: PointType): void {
  const point = points[index];
  const prev = points[(index - 1 + points.length) % points.length];
  const next = points[(index + 1) % points.length];
  if (!point || !prev || !next || type === pointType(point)) return;

  if (type === 'corner') {
    delete point.inHandle;
    delete point.outHandle;
    delete point.handleType;
    return;
  }
  if (type === 'free' && pointType(point) !== 'corner') {
    delete point.handleType;
    return;
  }

  let inLength = length(point.inHandle);
  let outLength = length(point.outHandle);
  // The shared line runs halfway between the two handles, or follows the only one there is.
  const along = { x: 0, y: 0 };
  if (inLength > MIN_LENGTH) {
    along.x -= point.inHandle!.x / inLength;
    along.y -= point.inHandle!.y / inLength;
  }
  if (outLength > MIN_LENGTH) {
    along.x += point.outHandle!.x / outLength;
    along.y += point.outHandle!.y / outLength;
  }
  if (length(along) < MIN_LENGTH) {
    along.x = next.x - prev.x;
    along.y = next.y - prev.y;
  }
  const size = length(along);
  if (size < MIN_LENGTH) return;

  if (inLength <= MIN_LENGTH) inLength = Math.hypot(point.x - prev.x, point.y - prev.y) * NEW_HANDLE;
  if (outLength <= MIN_LENGTH) outLength = Math.hypot(next.x - point.x, next.y - point.y) * NEW_HANDLE;
  if (type === 'symmetric') inLength = outLength = (inLength + outLength) / 2;

  point.inHandle = { x: (-along.x / size) * inLength, y: (-along.y / size) * inLength };
  point.outHandle = { x: (along.x / size) * outLength, y: (along.y / size) * outLength };
  if (type === 'free') delete point.handleType;
  else point.handleType = type;
}

/** For a new curve: handles that lie in one line stay so when they are moved later, others are free. */
export function linkAlignedHandles(point: PatternPoint): void {
  const { inHandle: a, outHandle: b } = point;
  const size = length(a) * length(b);
  if (a && b && size > 0 && a.x * b.x + a.y * b.y <= -ALIGNED * size) point.handleType = 'smooth';
  else delete point.handleType;
}

/** Move one handle; the other one follows as the type of the point asks. */
export function moveHandle(point: PatternPoint, which: 'in' | 'out', handle: Vec2): void {
  const [moved, other] = which === 'in' ? (['inHandle', 'outHandle'] as const) : (['outHandle', 'inHandle'] as const);
  point[moved] = handle;
  if (point.handleType === 'symmetric') {
    point[other] = { x: -handle.x, y: -handle.y };
  } else if (point.handleType === 'smooth' && length(handle) > MIN_LENGTH) {
    const ratio = -length(point[other]) / length(handle);
    point[other] = { x: handle.x * ratio, y: handle.y * ratio };
  }
}

/** Call after changing the length of only one handle: the point stays smooth, but is no longer symmetric. */
export function releaseSymmetric(point: PatternPoint): void {
  if (point.handleType === 'symmetric') point.handleType = 'smooth';
}
