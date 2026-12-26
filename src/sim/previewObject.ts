// The object that shows a fabric in the Fabrics panel: a ball with a round dish and a groove, on a foot that falls in folds.
// The dish, the groove and the folds show the fabric in shadow, on edges and on tight curves. It is the same for every
// fabric, so it doesn't show how one falls.

/** All in cm. */
const BALL = 6;
const DISH_DEPTH = 0.6;
const GROOVE_DEPTH = 0.55;
const FOOT_HEIGHT = 4;
const FOOT_TOP = 2.2;
const FOOT_BOTTOM = 6;
const FOLDS = 8;
/** Deep enough that the hem is about as long as that of a circle cut from flat fabric, so the threads are not squeezed. */
const FOLD_DEPTH = 0.85;
/** How far the dish looks up. */
const TILT = Math.PI / 6;

/** It is drawn this much larger than its threads say, so that it can stand in the light and shadow made for a mannequin. */
const ENLARGED = 7;
/** Height (m) of the floor it stands on, where the light is made for something of its size. */
export const PREVIEW_FLOOR = -0.97;

export interface PreviewObject {
  /** Four per corner: x, y, z in metres, standing on PREVIEW_FLOOR, and 1. */
  positions: Float32Array;
  /** Four per corner, as gather_smooth_normals in physics.wgsl leaves them: longer than 1 in hollows. */
  normals: Float32Array;
  /** Two per corner, in cm on the fabric. */
  uvs: Float32Array;
  indices: Uint32Array;
  /** The corners along the hem of the foot, in order. */
  hem: number[];
  /** In metres. */
  height: number;
}

type Point = [number, number, number];

const smoothstep = (from: number, to: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - from) / (to - from)));
  return t * t * (3 - 2 * t);
};
const degrees = (value: number) => (value * Math.PI) / 180;

/** Distance from the middle of the ball at an angle from the middle of the dish or, on the other half, from the back. */
function ballRadius(angle: number, dish: boolean): number {
  const groove = GROOVE_DEPTH * smoothstep(degrees(84), degrees(88), angle);
  if (!dish || angle > degrees(40)) return BALL - groove;
  const flat = (BALL * Math.cos(degrees(28)) - DISH_DEPTH) / Math.cos(angle);
  return flat + (BALL - flat) * smoothstep(degrees(26), degrees(31), angle);
}

export function makePreviewObject(): PreviewObject {
  const points: Point[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  /**
   * Rings of corners around a middle, each joined to the one before. `at` gives the place in the ring and the distance
   * along the fabric from the middle, so that the threads run straight across, as on a circle cut from flat fabric.
   */
  const addRings = (rings: number, around: number, at: (ring: number, turn: number) => Point, along: number[]): number[] => {
    const start = points.length;
    for (let ring = 0; ring < rings; ring++) {
      for (let i = 0; i < around; i++) {
        const turn = (2 * Math.PI * i) / around;
        points.push(at(ring, turn));
        uvs.push(along[ring]! * Math.cos(turn), along[ring]! * Math.sin(turn));
        if (ring === 0) continue;
        const next = (i + 1) % around;
        const [a, b] = [start + (ring - 1) * around + i, start + (ring - 1) * around + next];
        const [c, d] = [a + around, b + around];
        indices.push(a, c, b, b, c, d);
      }
    }
    return Array.from({ length: around }, (_, i) => start + (rings - 1) * around + i);
  };

  const centre = FOOT_HEIGHT + Math.sqrt(BALL ** 2 - FOOT_TOP ** 2);
  for (const side of [1, -1]) {
    const rings = 121;
    // The first ring is so small that it closes the ball.
    const angles = Array.from({ length: rings }, (_, ring) => Math.max(1e-3, (ring / (rings - 1)) * (Math.PI / 2)));
    const profile = angles.map((angle) => {
      const r = ballRadius(angle, side === 1);
      return [r * Math.sin(angle), r * Math.cos(angle)] as const;
    });
    let length = 0;
    const along = profile.map(([r, h], i) => {
      const before = profile[i - 1];
      return (length += before ? Math.hypot(r - before[0], h - before[1]) : r);
    });
    addRings(rings, 128, (ring, turn) => {
      const [r, h] = profile[ring]!;
      const [x, y, z] = [r * Math.cos(turn) * side, r * Math.sin(turn), h * side];
      return [x, centre + y * Math.cos(TILT) + z * Math.sin(TILT), z * Math.cos(TILT) - y * Math.sin(TILT)];
    }, along);
  }

  const rings = 25;
  const slant = Math.hypot(FOOT_BOTTOM - FOOT_TOP, FOOT_HEIGHT);
  const hem = addRings(rings, FOLDS * 18, (ring, turn) => {
    const down = ring / (rings - 1);
    // Steep at the top and flaring out below, like a skirt.
    const r = FOOT_TOP + (FOOT_BOTTOM - FOOT_TOP) * down ** 1.4 + FOLD_DEPTH * smoothstep(0, 1, down) * Math.cos(FOLDS * turn);
    return [r * Math.sin(turn), FOOT_HEIGHT * (1 - down) + 0.35 * (1 - down), r * Math.cos(turn)];
  }, Array.from({ length: rings }, (_, ring) => FOOT_TOP + (slant * ring) / (rings - 1)));

  const scale = ENLARGED / 100;
  return {
    positions: new Float32Array(points.flatMap(([x, y, z]) => [x * scale, y * scale + PREVIEW_FLOOR, z * scale, 1])),
    normals: smoothNormals(points, indices),
    uvs: new Float32Array(uvs),
    indices: new Uint32Array(indices),
    hem,
    height: (centre + BALL) * scale,
  };
}

/** The same as gather_smooth_normals in physics.wgsl does for a garment. */
function smoothNormals(points: Point[], indices: number[]): Float32Array {
  const sums = points.map((): Point => [0, 0, 0]);
  const minus = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const corners = (i: number) => [indices[i]!, indices[i + 1]!, indices[i + 2]!] as const;
  for (let i = 0; i < indices.length; i += 3) {
    const [a, b, c] = corners(i);
    const [u, v] = [minus(points[b]!, points[a]!), minus(points[c]!, points[a]!)];
    const face: Point = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    for (const corner of [a, b, c]) for (const k of [0, 1, 2] as const) sums[corner]![k] += face[k];
  }
  const units = sums.map((n): Point => {
    const length = Math.hypot(...n) || 1;
    return [n[0] / length, n[1] / length, n[2] / length];
  });

  const hollow = new Float64Array(points.length);
  const count = new Uint32Array(points.length);
  for (let i = 0; i < indices.length; i += 3) {
    const triangle = corners(i);
    for (const from of triangle) {
      for (const to of triangle) {
        if (from === to) continue;
        const d = minus(points[to]!, points[from]!).map((v) => v / 100) as Point; // in metres, at its true size
        const n = units[from]!;
        hollow[from]! += (2 * (d[0] * n[0] + d[1] * n[1] + d[2] * n[2])) / Math.max(d[0] ** 2 + d[1] ** 2 + d[2] ** 2, 1e-6);
        count[from]!++;
      }
    }
  }
  const out = new Float32Array(points.length * 4);
  units.forEach((n, i) => {
    const length = 1 + Math.min(0.5, Math.max(-0.5, hollow[i]! / Math.max(count[i]!, 1) / 60));
    out.set([n[0] * length, n[1] * length, n[2] * length, 0], i * 4);
  });
  return out;
}

/** Strips that show the thickness of the fabric along the hem, as edgeStrips in GarmentMeshData. */
export function hemStrips({ hem }: PreviewObject, thickness: number): Uint32Array {
  const strips = new Uint32Array(hem.length * 3);
  const widths = new Float32Array(strips.buffer);
  hem.forEach((corner, i) => {
    strips.set([corner, hem[(i + 1) % hem.length]!], i * 3);
    widths[i * 3 + 2] = thickness * ENLARGED;
  });
  return strips;
}
