// Mesh data that public/shaders/collision.wgsl needs to keep cloth layers apart.
import type { GarmentMeshData } from '../types';

/** Distance kept between layers (m). */
const LAYER_THICKNESS = 0.004;
/** Pairs further apart than this are not looked at (m). */
const SEARCH_MARGIN = 0.02;
const NONE = 0xffffffff;
/** Set in `weld` where layers may touch. */
const HELD = 0x80000000;

export interface CollisionMesh {
  numEdges: number;
  /** Per edge: its ends (lower index first), the opposite corner, and that of the second face or NONE. */
  edges: Uint32Array;
  /** `facesU32` with, in the fourth value, one bit for each edge the face is the first to use. */
  faces: Uint32Array;
  /** Vertices that are sewn together, opposite each other on a slit, or held close to a knot, share a value and never collide. */
  weld: Uint32Array;
  cellSize: number;
  thickness: number;
  margin: number;
}

export function buildCollisionMesh(mesh: GarmentMeshData): CollisionMesh {
  const { numVerts, numFaces } = mesh;
  const faces = new Uint32Array(mesh.facesU32);
  const edges: number[] = [];
  const edgeAt = new Map<number, number>();
  const at = (v: number) => mesh.positions.subarray(v * 4, v * 4 + 3);
  const distance = (a: ArrayLike<number>, b: ArrayLike<number>) => Math.hypot(a[0]! - b[0]!, a[1]! - b[1]!, a[2]! - b[2]!);
  let longestEdge = 0;
  let faceRadius = 0;

  for (let f = 0; f < numFaces; f++) {
    const corners = [...faces.subarray(f * 4, f * 4 + 3)];
    const [a, b, c] = corners.map(at) as [Float32Array, Float32Array, Float32Array];
    const centre = [0, 1, 2].map((k) => (a[k]! + b[k]! + c[k]!) / 3);
    let owned = 0;
    for (let j = 0; j < 3; j++) {
      const u = Math.min(corners[j]!, corners[(j + 1) % 3]!);
      const v = Math.max(corners[j]!, corners[(j + 1) % 3]!);
      const opposite = corners[(j + 2) % 3]!;
      const key = u * numVerts + v;
      const known = edgeAt.get(key);
      if (known !== undefined) {
        edges[known + 3] = opposite;
        continue;
      }
      edgeAt.set(key, edges.length);
      edges.push(u, v, opposite, NONE);
      owned |= 1 << j;
      const length = distance(at(u), at(v));
      longestEdge = Math.max(longestEdge, length);
      faceRadius = Math.max(faceRadius, distance(at(u), centre), distance(at(v), centre));
    }
    faces[f * 4 + 3] = owned;
  }

  const weld = new Uint32Array(numVerts).map((_, v) => v);
  const root = (v: number): number => {
    while (weld[v] !== v) v = weld[v]!;
    return v;
  };
  const join = (pairs: Uint32Array, count: number): void => {
    for (let s = 0; s < count; s++) {
      const a = root(pairs[s * 2]!);
      const b = root(pairs[s * 2 + 1]!);
      weld[Math.max(a, b)] = Math.min(a, b);
    }
  };
  join(mesh.stitchesU32, mesh.numStitches);
  // The two sides of a slit start in the same place, and the distance kept between layers would push it open.
  join(mesh.slitPairs, mesh.slitPairs.length / 2);
  // Pushing apart what a knot pulls together would never come to rest.
  join(mesh.heldPairs, mesh.heldPairs.length / 2);
  for (let v = 0; v < numVerts; v++) weld[v] = root(v);
  const held = new Set([...mesh.heldCorners].map((v) => weld[v]));
  for (let v = 0; v < numVerts; v++) if (held.has(weld[v])) weld[v] = (weld[v]! | HELD) >>> 0;

  return {
    numEdges: edges.length / 4,
    edges: new Uint32Array(edges.length > 0 ? edges : [0, 0, 0, 0]),
    faces,
    weld,
    // An edge and a triangle within the margin have centres at most this far apart, with room for 20% stretch.
    cellSize: 1.2 * (longestEdge / 2 + faceRadius) + SEARCH_MARGIN,
    thickness: LAYER_THICKNESS,
    margin: SEARCH_MARGIN,
  };
}
