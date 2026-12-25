// Which part of the cloth follows the pointer when it is pulled in the 3D view.
import type { GarmentMeshData } from '../types';

/** The cloth up to this far from the pointer is pulled along, less with distance (m). */
const REACH = 0.15;

type Links = Pick<GarmentMeshData, 'numVerts' | 'numFaces' | 'facesU32' | 'numStitches' | 'stitchesU32'>;

/** For each corner, the ones it shares a triangle or a seam with. */
export function clothNeighbours({ numVerts, numFaces, facesU32, numStitches, stitchesU32 }: Links): Set<number>[] {
  const near = Array.from({ length: numVerts }, () => new Set<number>());
  const link = (a: number, b: number) => {
    near[a]!.add(b);
    near[b]!.add(a);
  };
  for (let f = 0; f < numFaces; f++) {
    const [a, b, c] = [facesU32[f * 4]!, facesU32[f * 4 + 1]!, facesU32[f * 4 + 2]!];
    link(a, b);
    link(b, c);
    link(c, a);
  }
  for (let s = 0; s < numStitches; s++) link(stitchesU32[s * 2]!, stitchesU32[s * 2 + 1]!);
  return near;
}

/**
 * How much each corner follows: 1 at `start`, down to 0 at the edge of the reach. The distance runs along the cloth and
 * over its seams, so the back of a sleeve or a layer underneath is not pulled with the front.
 */
export function pullWeights(near: Set<number>[], positions: ArrayLike<number>, start: number): Map<number, number> {
  const distance = new Map([[start, 0]]);
  const open = new Set([start]);
  for (const v of open) {
    open.delete(v); // comes back below if a shorter way is found
    for (const w of near[v]!) {
      const d = distance.get(v)! + Math.hypot(
        positions[v * 4]! - positions[w * 4]!,
        positions[v * 4 + 1]! - positions[w * 4 + 1]!,
        positions[v * 4 + 2]! - positions[w * 4 + 2]!,
      );
      if (d >= Math.min(REACH, distance.get(w) ?? Infinity)) continue;
      distance.set(w, d);
      open.add(w);
    }
  }
  return new Map([...distance].map(([v, d]) => [v, 1 - d / REACH]));
}
