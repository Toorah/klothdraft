// Move and turn handles for the selected piece, drawn as SVG over the 3D view.
import { axisRotation, NO_ROTATION, type PieceMove, type Triple } from '../pattern/placement';

export type Axis = 0 | 1 | 2;
export interface GizmoHandle {
  kind: 'move' | 'turn';
  axis: Axis;
}
export interface Ray {
  origin: Triple;
  dir: Triple;
}
export interface ScreenPoint {
  x: number;
  y: number;
}
export interface GizmoView {
  eye: Triple;
  /** World point to CSS pixels in the view. */
  toScreen(p: Triple): ScreenPoint;
  /** Metres covered by one pixel at `p`. */
  metresPerPx(p: Triple): number;
}

const RING_PX = 66;
const ARROW_PX: [number, number] = [76, 118];
const AXES: Triple[] = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
/** Below this, a ring is seen too much from the side to follow the pointer around it. */
const EDGE_ON = 0.35;

const add = (a: Triple, b: Triple, s = 1): Triple => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const dot = (a: Triple, b: Triple) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Triple, b: Triple): Triple => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
const unit = (a: Triple): Triple => {
  const l = Math.hypot(...a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};

export function intersectPlane(ray: Ray, point: Triple, normal: Triple): Triple | null {
  const denom = dot(ray.dir, normal);
  if (Math.abs(denom) < 1e-4) return null;
  const t = dot(add(point, ray.origin, -1), normal) / denom;
  return t > 0.05 ? add(ray.origin, ray.dir, t) : null;
}

/** On-screen line of a handle; empty when it cannot be used from this side. */
export function handleOutline(handle: GizmoHandle, center: Triple, view: GizmoView): ScreenPoint[] {
  const axis = AXES[handle.axis]!;
  const scale = view.metresPerPx(center);
  if (handle.kind === 'move') {
    const [from, to] = ARROW_PX.map((px) => view.toScreen(add(center, axis, px * scale)));
    const shown = Math.hypot(to!.x - from!.x, to!.y - from!.y);
    return shown < 0.35 * (ARROW_PX[1] - ARROW_PX[0]) ? [] : [from!, to!];
  }
  const toEye = unit(add(view.eye, center, -1));
  const facing = dot(toEye, axis);
  // Start at the point nearest the camera, and leave out the half behind the centre.
  const near = Math.abs(facing) > 0.98
    ? AXES[(handle.axis + 1) % 3]!
    : unit(add(toEye, axis, -facing));
  const side = cross(axis, near);
  const half = Math.abs(facing) > 0.9 ? Math.PI : Math.PI / 2;
  const points: ScreenPoint[] = [];
  for (let i = -24; i <= 24; i++) {
    const a = (i / 24) * half;
    const dir = add([0, 0, 0], near, Math.cos(a));
    points.push(view.toScreen(add(center, add(dir, side, Math.sin(a)), RING_PX * scale)));
  }
  return points;
}

function distanceToLine(p: ScreenPoint, line: ScreenPoint[]): number {
  let best = Infinity;
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]!;
    const b = line[i]!;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy || 1)));
    best = Math.min(best, Math.hypot(p.x - a.x - t * dx, p.y - a.y - t * dy));
  }
  return best;
}

/** Follow a drag on `handle`: returns the piece's move for each new pointer position. */
export function startHandleDrag(
  handle: GizmoHandle,
  center: Triple,
  view: GizmoView,
  startRay: Ray,
  startAt: ScreenPoint,
): (ray: Ray, at: ScreenPoint) => PieceMove {
  const axis = AXES[handle.axis]!;

  if (handle.kind === 'move') {
    // Point of the axis line closest to the pointer ray.
    const along = (ray: Ray): number | null => {
      const b = dot(axis, ray.dir);
      if (1 - b * b < 1e-3) return null;
      const w = add(center, ray.origin, -1);
      return (b * dot(ray.dir, w) - dot(axis, w)) / (1 - b * b);
    };
    const start = along(startRay) ?? 0;
    let last = start;
    return (ray) => {
      last = along(ray) ?? last;
      return { rotation: NO_ROTATION, pivot: center, offset: add([0, 0, 0], axis, last - start) };
    };
  }

  const turn = (angle: number): PieceMove => ({
    rotation: axisRotation(handle.axis, angle),
    pivot: center,
    offset: [0, 0, 0],
  });
  const toEye = unit(add(view.eye, center, -1));
  const facing = dot(toEye, axis);
  const startHit = Math.abs(facing) > EDGE_ON ? intersectPlane(startRay, center, axis) : null;
  if (startHit) {
    const from = add(startHit, center, -1);
    let last = 0;
    return (ray) => {
      const hit = intersectPlane(ray, center, axis);
      if (hit) {
        const to = add(hit, center, -1);
        last = Math.atan2(dot(cross(from, to), axis), dot(from, to));
      }
      return turn(last);
    };
  }

  // Seen from the side: dragging along the ring turns it as if the pointer pushed its near edge.
  const near = unit(add(toEye, axis, -facing));
  const radius = RING_PX * view.metresPerPx(center);
  const a = view.toScreen(add(center, near, radius));
  const b = view.toScreen(add(add(center, near, radius), cross(axis, near), radius * 0.01));
  const vx = (b.x - a.x) / 0.01;
  const vy = (b.y - a.y) / 0.01;
  const speed2 = vx * vx + vy * vy || 1;
  return (_ray, at) => turn(((at.x - startAt.x) * vx + (at.y - startAt.y) * vy) / speed2);
}

const SVG_NS = 'http://www.w3.org/2000/svg';
const HANDLES: GizmoHandle[] = (['turn', 'move'] as const).flatMap((kind) =>
  ([0, 1, 2] as const).map((axis) => ({ kind, axis })),
);

export class PieceGizmo {
  /** Handle under the pointer or being dragged. */
  active: GizmoHandle | null = null;
  private svg = document.createElementNS(SVG_NS, 'svg');
  private groups: SVGGElement[];
  private outlines: ScreenPoint[][] = [];

  constructor(canvas: HTMLCanvasElement) {
    this.svg.classList.add('gizmo');
    this.svg.setAttribute('aria-hidden', 'true');
    this.groups = HANDLES.map(({ axis }) => {
      const group = document.createElementNS(SVG_NS, 'g');
      group.classList.add(`axis-${'xyz'[axis]}`);
      group.append(document.createElementNS(SVG_NS, 'path'), document.createElementNS(SVG_NS, 'path'));
      this.svg.append(group);
      return group;
    });
    canvas.after(this.svg);
  }

  /** Redraw around `center`, or hide when there is nothing to move. */
  update(center: Triple | null, view: GizmoView): void {
    this.svg.style.display = center ? '' : 'none';
    this.outlines = center ? HANDLES.map((h) => handleOutline(h, center, view)) : [];
    this.outlines.forEach((line, i) => {
      let d = line.map((p, n) => `${n ? 'L' : 'M'}${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join('');
      if (HANDLES[i]!.kind === 'move' && line.length === 2) d += arrowHead(line[0]!, line[1]!);
      const group = this.groups[i]!;
      for (const path of group.children) path.setAttribute('d', d);
      group.classList.toggle('active', HANDLES[i] === this.active);
    });
  }

  hit(at: ScreenPoint, reachPx: number): GizmoHandle | null {
    let best: GizmoHandle | null = null;
    let bestDistance = reachPx;
    this.outlines.forEach((line, i) => {
      const distance = distanceToLine(at, line);
      if (distance < bestDistance) {
        bestDistance = distance;
        best = HANDLES[i]!;
      }
    });
    return best;
  }
}

function arrowHead(from: ScreenPoint, to: ScreenPoint): string {
  const l = Math.hypot(to.x - from.x, to.y - from.y) || 1;
  const ux = ((to.x - from.x) / l) * 10;
  const uy = ((to.y - from.y) / l) * 10;
  const corner = (s: number) => `${(to.x - ux - s * uy * 0.7).toFixed(1)} ${(to.y - uy + s * ux * 0.7).toFixed(1)}`;
  return `M${corner(1)}L${to.x.toFixed(1)} ${to.y.toFixed(1)}L${corner(-1)}`;
}
