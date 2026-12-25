import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress, PRESETS } from '../src/pattern/presets';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { buildCollisionMesh } from '../src/sim/clothCollision';
import { wrapJacket } from '../src/pattern/wrapJacket';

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

  /** The jacket with the later front placed 2 cm behind the other one. */
  const behind = (change?: (jacket: ReturnType<typeof wrapJacket>) => void) =>
    jacketMesh((j) => {
      j.panels[2]!.placement.position.z = 0.125;
      change?.(j);
    });
  const front = (mesh: ReturnType<typeof jacketMesh>, piece: number) => Math.max(...pieceZ(mesh, piece));

  it('moves a piece that was placed apart in the wrong order', () => {
    const mesh = behind();
    expect(front(mesh, 1)).toBeCloseTo(0.145, 3);
    expect(front(mesh, 2)).toBeGreaterThan(front(mesh, 1) + 0.004);
    expect(mesh.layerShifts.get('Left front')![2]).toBeCloseTo(front(mesh, 2) - 0.125, 3);
  });

  it('leaves locked pieces where they are, and puts earlier ones under them', () => {
    const top = behind((j) => { j.panels[2]!.locked = true; });
    expect(front(top, 2)).toBeCloseTo(0.125, 5);
    expect(front(top, 1)).toBeLessThan(0.121);
    const both = behind((j) => { j.panels[1]!.locked = j.panels[2]!.locked = true; });
    expect([front(both, 1), front(both, 2)].map((z) => Math.round(z * 1000))).toEqual([145, 125]);
    expect(both.layerShifts.size).toBe(0);
  });

  it('stacks a copy that lies exactly on its original', () => {
    const mesh = jacketMesh((j) => { j.panels.push({ ...j.panels[0]!, id: 'copy' }); });
    expect(Math.min(...pieceZ(mesh, 3))).toBeCloseTo(-0.151, 4);
  });

  it('puts the later of two sleeves around the other one, on the same arm only', () => {
    const { panels, seams } = PRESETS.find((p) => p.id === 'sleeved-top')!.create();
    const sleeves = panels.flatMap((p, i) => (p.placement.zone.endsWith('arm') ? [i] : []));
    const sleeve = panels[sleeves[0]!]!;
    const outer = { ...sleeve, id: 'outer' };
    const own = seams.filter((s) => s.panelA === sleeve.id && s.panelB === sleeve.id).map((s) => ({ ...s, id: 'outer seam', panelA: 'outer', panelB: 'outer' }));
    const before = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 3);
    const mesh = buildGarmentMesh([...panels, outer], [...seams, ...own], DEFAULT_FABRICS, 3);
    expect(mesh.positions.slice(0, before.positions.length)).toEqual(before.positions);
    const at = (piece: number) => Array.from(mesh.panelIds).flatMap((p, v) => (p === piece ? [mesh.positions.slice(v * 4, v * 4 + 3)] : []));
    const [inside, outside] = [at(sleeves[0]!), at(panels.length)];
    const gaps = outside.map((p, i) => Math.hypot(...p.map((x, k) => x - inside[i]![k]!)));
    expect(Math.min(...gaps)).toBeGreaterThan(0.005);
    expect(Math.max(...gaps)).toBeLessThan(0.02);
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
