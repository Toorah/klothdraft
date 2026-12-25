import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress } from '../src/pattern/presets';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { clothNeighbours, pullWeights } from '../src/sim/clothPull';

const { panels, seams } = createBodiceALineDress();
const mesh = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 3);
const near = clothNeighbours(mesh);
const at = (v: number) => mesh.positions.subarray(v * 4, v * 4 + 3);
const apart = (a: number, b: number) => Math.hypot(...[0, 1, 2].map((k) => at(a)[k]! - at(b)[k]!));

describe('pulling cloth', () => {
  it('takes the cloth around the pointer, less with distance', () => {
    const start = near.findIndex((_, v) => mesh.panelIds[v] === 0);
    const weights = pullWeights(near, mesh.positions, start);
    expect(weights.get(start)).toBe(1);
    expect(weights.size).toBeGreaterThan(10);
    for (const [v, weight] of weights) {
      expect(weight).toBeGreaterThan(0);
      expect(weight).toBeLessThanOrEqual(1 - apart(start, v) / 0.15 + 1e-6);
    }
  });

  it('follows the cloth over a seam, but does not reach a layer that only lies near', () => {
    // Everything in one spot: only the way along triangles and seams counts.
    const flat = new Float32Array(mesh.positions.length);
    const reached = pullWeights(near, flat, 0);
    expect(new Set([...reached.keys()].map((v) => mesh.panelIds[v])).size).toBe(panels.length);

    const unsewn = clothNeighbours({ ...mesh, numStitches: 0 });
    const alone = pullWeights(unsewn, flat, 0);
    expect(new Set([...alone.keys()].map((v) => mesh.panelIds[v]))).toEqual(new Set([mesh.panelIds[0]]));
  });
});
