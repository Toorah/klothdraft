import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress } from '../src/pattern/presets';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { buildCollisionMesh } from '../src/sim/clothCollision';
import { wrapJacket } from './fixtures/wrapJacket';

const jacketMesh = (change?: (jacket: ReturnType<typeof wrapJacket>) => void) => {
  const jacket = wrapJacket(false);
  change?.(jacket);
  return buildGarmentMesh(jacket.panels, jacket.seams, DEFAULT_FABRICS, 3);
};
/** Positions of the corners of one piece. */
const pieceZ = (mesh: ReturnType<typeof jacketMesh>, piece: number) =>
  Array.from(mesh.panelIds).flatMap((p, v) => (p === piece ? [mesh.positions[v * 4 + 2]!] : []));

describe('start layers', () => {
  it('puts the later of two overlapping fronts on top and leaves the rest alone', () => {
    const both = jacketMesh();
    const alone = jacketMesh((j) => j.panels.splice(1, 1));
    const lift = pieceZ(both, 2).map((z, i) => z - pieceZ(alone, 1)[i]!);
    expect(Math.min(...lift)).toBeGreaterThan(0.004);
    expect(Math.max(...lift)).toBeLessThan(0.012);
    const without = jacketMesh((j) => j.panels.pop());
    expect(pieceZ(both, 0)).toEqual(pieceZ(without, 0));
    expect(pieceZ(both, 1)).toEqual(pieceZ(without, 1));
  });

  it('keeps the order of pieces that were placed apart by hand', () => {
    const mesh = jacketMesh((j) => { j.panels[2]!.placement.position.z = 0.125; });
    expect(Math.max(...pieceZ(mesh, 2))).toBeCloseTo(0.125, 5);
  });

  it('does not move the pieces of the default dress', () => {
    const { panels, seams } = createBodiceALineDress();
    const mesh = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 3);
    panels.forEach((panel, i) => {
      const z = pieceZ(mesh, i).map(Math.abs);
      expect(Math.max(...z)).toBeCloseTo(Math.abs(panel.placement.position.z), 2);
    });
  });
});

describe('collision mesh', () => {
  const mesh = jacketMesh();
  const collision = buildCollisionMesh(mesh);

  it('lists every edge once, with the corners on both sides', () => {
    // V - E + F = 1 for each piece without holes
    expect(mesh.numVerts - collision.numEdges + mesh.numFaces).toBe(3);
    const owned = Array.from({ length: mesh.numFaces }, (_, f) => collision.faces[f * 4 + 3]!)
      .reduce((n, bits) => n + (bits & 1) + ((bits >> 1) & 1) + ((bits >> 2) & 1), 0);
    expect(owned).toBe(collision.numEdges);
    const inner = Array.from({ length: collision.numEdges }, (_, e) => collision.edges[e * 4 + 3]!).filter((v) => v !== 0xffffffff);
    expect(inner.length).toBe(mesh.numHinges);
  });

  it('welds exactly the corners that are sewn together', () => {
    for (let s = 0; s < mesh.numStitches; s++) {
      expect(collision.weld[mesh.stitchesU32[s * 2]!]).toBe(collision.weld[mesh.stitchesU32[s * 2 + 1]!]);
    }
    const sewn = new Set(mesh.stitchesU32);
    collision.weld.forEach((w, v) => {
      if (!sewn.has(v)) expect(w).toBe(v);
    });
  });
});
