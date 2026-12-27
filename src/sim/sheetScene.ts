// What the Fabrics page shows: a sheet that hangs from two points and falls over an uneven stone.
import { buildGarmentMesh } from '../pattern/triangulate';
import type { FabricPreset, GarmentMeshData, PatternPanel } from '../types';
import { SKINNED_VERTEX_STRIDE } from './avatarLoader';
import { PREVIEW_FLOOR } from './previewObject';

/** All in cm. The sheet hangs from the corners of its upper edge, which are closer together than it is wide, so it sags. */
export const SHEET_WIDTH = 84;
export const SHEET_LENGTH = 95;
const HANGS_APART = 72;
/** Higher than the sheet is long, so that it clears the floor. */
const HANGS_AT = 102;
/** Behind the middle of the stone, so that the sheet lies over its top. */
const HANGS_BEHIND = 20;
/** How far from a corner the cloth is held, as by a clip. */
const CLIP = 3;
/** Finer cloth would fall in slow motion on common devices. */
const DETAIL = 2.4;

/** The stone, in metres. */
const STONE_MIDDLE = 0.27;
const STONE_SIZE = [0.18, 0.31, 0.16] as const;
/** Bumps and hollows: the way they point, how far they stand out, and how narrow they are. */
const BUMPS: ReadonlyArray<readonly [x: number, y: number, z: number, out: number, narrow: number]> = [
  [-0.6, 0.75, 0.25, 0.5, 12],
  [0.85, 0.3, 0.45, 0.65, 10],
  [0.3, 0.8, 0.45, -0.2, 9],
  [-0.65, -0.05, 0.75, 0.45, 11],
  [0.3, 0.2, -0.95, 0.35, 8],
];

export interface Stone {
  /** Three per corner, in metres, standing on PREVIEW_FLOOR. */
  positions: Float32Array;
  indices: Uint32Array;
  /** The same corners for Viewport3D.makeForm. */
  vertexBytes: Uint8Array;
}

export function makeStone(): Stone {
  const rings = 72;
  const around = 144;
  const positions: number[] = [];
  const indices: number[] = [];
  for (let ring = 0; ring <= rings; ring++) {
    const down = (Math.PI * ring) / rings;
    for (let i = 0; i < around; i++) {
      const turn = (2 * Math.PI * i) / around;
      const way = [Math.sin(down) * Math.sin(turn), Math.cos(down), Math.sin(down) * Math.cos(turn)] as const;
      let out = 1;
      for (const [x, y, z, height, narrow] of BUMPS) {
        const along = (way[0] * x + way[1] * y + way[2] * z) / Math.hypot(x, y, z);
        out += height * Math.exp(narrow * (along - 1));
      }
      const [x, y, z] = way.map((v, k) => v * out * STONE_SIZE[k]!) as [number, number, number];
      positions.push(x, PREVIEW_FLOOR + Math.max(0, STONE_MIDDLE + y), z);
      if (ring === rings) continue;
      const [a, b] = [ring * around + i, ring * around + ((i + 1) % around)];
      if (ring > 0) indices.push(a, a + around, b);
      if (ring < rings - 1) indices.push(b, a + around, b + around);
    }
  }

  const normals = new Float32Array(positions.length);
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t]! * 3, indices[t + 1]! * 3, indices[t + 2]! * 3];
    const side = (from: number, to: number, k: number) => positions[to + k]! - positions[from + k]!;
    for (const k of [0, 1, 2]) {
      const [m, n] = [(k + 1) % 3, (k + 2) % 3];
      const face = side(a, b, m) * side(a, c, n) - side(a, b, n) * side(a, c, m);
      for (const corner of [a, b, c]) normals[corner + k]! += face;
    }
  }
  const vertexBytes = new Uint8Array((positions.length / 3) * SKINNED_VERTEX_STRIDE);
  const values = new Float32Array(vertexBytes.buffer);
  for (let v = 0; v < positions.length / 3; v++) {
    const at = (v * SKINNED_VERTEX_STRIDE) / 4;
    values.set(positions.slice(v * 3, v * 3 + 3), at);
    values.set(normals.subarray(v * 3, v * 3 + 3), at + 3);
    values[at + 7] = 1; // follows the first bone
  }
  return { positions: new Float32Array(positions), indices: new Uint32Array(indices), vertexBytes };
}

/** The sheet before it falls: smooth, bent forward and sloping down over the stone. */
export function makeSheet(fabric: FabricPreset): GarmentMeshData {
  const corners = [[0, 0], [SHEET_WIDTH, 0], [SHEET_WIDTH, SHEET_LENGTH], [0, SHEET_LENGTH]] as const;
  const panel: PatternPanel = {
    id: 'sheet',
    name: 'Sheet',
    points: corners.map(([x, y]) => ({ x, y })),
    fabricId: fabric.id,
    canvasOffset: { x: 0, y: 0 },
    placement: { zone: 'flat', position: { x: 0, y: 0, z: 0 }, rotationY: 0, curvature: 0 },
  };
  const mesh = buildGarmentMesh([panel], [], [fabric], DETAIL);

  // Bent along a circle, so that its width stays the same while its corners come closer together.
  let half = 1;
  for (let i = 0; i < 30; i++) half -= (Math.sin(half) / half - HANGS_APART / SHEET_WIDTH) / ((half * Math.cos(half) - Math.sin(half)) / half ** 2);
  const radius = SHEET_WIDTH / 2 / half;
  const slope = (30 * Math.PI) / 180;
  for (let v = 0; v < mesh.numVerts; v++) {
    const [x, y] = [mesh.uvs[v * 2]!, mesh.uvs[v * 2 + 1]!];
    const turn = (x / SHEET_WIDTH - 0.5) * 2 * half;
    const bulge = radius * (Math.cos(turn) - Math.cos(half));
    const down = SHEET_LENGTH - y;
    const at = [
      (radius * Math.sin(turn)) / 100,
      PREVIEW_FLOOR + (HANGS_AT - down * Math.sin(slope) + bulge * Math.cos(slope)) / 100,
      (down * Math.cos(slope) - HANGS_BEHIND + bulge * Math.sin(slope)) / 100,
      1,
    ];
    mesh.positions.set(at, v * 4);
    const held = Math.min(Math.hypot(x, down), Math.hypot(SHEET_WIDTH - x, down)) < CLIP;
    mesh.pinTargets.set(held ? at : [0, 0, 0, 0], v * 4);
  }
  return mesh;
}
