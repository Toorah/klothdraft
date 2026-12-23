import { describe, expect, it } from 'vitest';

import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress, createSimpleTop } from '../src/pattern/presets';
import { exportPanelsToSvg, importSvgToPanels } from '../src/pattern/svgIO';
import { recolorSeamLines, seamColorRgba8, useLightSeamColors } from '../src/pattern/seamColors';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import type { PatternPanel, Seam } from '../src/types';

const FABRIC_ID = 'cotton-poplin';

/** Shoelace area in cm^2; positive means the loop is counter-clockwise. */
function signedAreaCm2(panel: PatternPanel): number {
  const points = panel.points;
  let area2 = 0;
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i]!;
    const q = points[(i + 1) % points.length]!;
    area2 += p.x * q.y - q.x * p.y;
  }
  return area2 * 0.5;
}

function bboxCm(panel: PatternPanel): { width: number; height: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const point of panel.points) {
    if (point.x < minX) minX = point.x;
    if (point.y < minY) minY = point.y;
    if (point.x > maxX) maxX = point.x;
    if (point.y > maxY) maxY = point.y;
  }
  return { width: maxX - minX, height: maxY - minY };
}

function expectValidSeams(panels: PatternPanel[], seams: Seam[]): void {
  const byId = new Map(panels.map((panel) => [panel.id, panel]));
  expect(new Set(byId.keys()).size).toBe(panels.length);

  for (const seam of seams) {
    const panelA = byId.get(seam.panelA);
    const panelB = byId.get(seam.panelB);
    expect(panelA, `missing panel ${seam.panelA}`).toBeDefined();
    expect(panelB, `missing panel ${seam.panelB}`).toBeDefined();

    expect(Number.isInteger(seam.edgeA)).toBe(true);
    expect(Number.isInteger(seam.edgeB)).toBe(true);
    expect(seam.edgeA).toBeGreaterThanOrEqual(0);
    expect(seam.edgeA).toBeLessThan(panelA!.points.length);
    expect(seam.edgeB).toBeGreaterThanOrEqual(0);
    expect(seam.edgeB).toBeLessThan(panelB!.points.length);
  }
}

describe('pattern presets', () => {
  it('builds the four-panel A-line dress with valid seams and CCW outlines', () => {
    const { panels, seams } = createBodiceALineDress();

    expect(panels).toHaveLength(4);
    expect(seams).toHaveLength(8);
    expect(panels.map((panel) => panel.id)).toEqual([
      'front-bodice',
      'back-bodice',
      'front-skirt',
      'back-skirt',
    ]);

    for (const panel of panels) {
      expect(panel.points.length).toBeGreaterThanOrEqual(3);
      expect(signedAreaCm2(panel)).toBeGreaterThan(0);
    }

    expectValidSeams(panels, seams);
  });

  it('builds the simple top with two panels and valid seams', () => {
    const { panels, seams } = createSimpleTop();

    expect(panels).toHaveLength(2);
    expect(seams).toHaveLength(4);
    expect(panels.map((panel) => panel.id)).toEqual(['front-top', 'back-top']);

    for (const panel of panels) {
      expect(panel.points.length).toBeGreaterThanOrEqual(3);
      expect(signedAreaCm2(panel)).toBeGreaterThan(0);
    }

    expectValidSeams(panels, seams);
  });
});

describe('buildGarmentMesh', () => {
  it('traces both edges of each seam in that seam\'s colour and leaves other edges out', () => {
    const { panels, seams } = createSimpleTop();
    const mesh = buildGarmentMesh(panels, [seams[1]!, seams[2]!], DEFAULT_FABRICS, 3);

    const panelsByColor = new Map<number, Set<number>>();
    for (let i = 0; i < mesh.seamLines.length; i += 3) {
      const [a, b, color] = mesh.seamLines.subarray(i, i + 3) as unknown as [number, number, number];
      if (color >>> 24 !== 0xff) continue; // connector between the two edges
      expect(mesh.panelIds[a]).toBe(mesh.panelIds[b]);
      panelsByColor.set(color, (panelsByColor.get(color) ?? new Set()).add(mesh.panelIds[a]!));
    }
    expect([...panelsByColor.keys()]).toEqual([seamColorRgba8(0), seamColorRgba8(1)]);
    for (const ids of panelsByColor.values()) expect(ids.size).toBe(2);
    expect(seamColorRgba8(0)).toBe(0xff727bff); // #ff7b72 as little-endian rgba8

    expect(buildGarmentMesh(panels, [], DEFAULT_FABRICS, 3).seamLines).toHaveLength(0);
  });

  it('repaints seam lines for a light background and back', () => {
    const lines = Uint32Array.of(3, 4, seamColorRgba8(0), 5, 6, seamColorRgba8(9, 0.45));
    const onDark = lines.slice();
    useLightSeamColors(true);
    recolorSeamLines(lines);
    expect(lines).toEqual(Uint32Array.of(3, 4, 0xff2b35d1, 5, 6, seamColorRgba8(1, 0.45)));
    expect(lines).not.toEqual(onDark);
    useLightSeamColors(false);
    recolorSeamLines(lines);
    expect(lines).toEqual(onDark);
  });

  it('connects sewn vertices across a seam and crosses the connectors when it is reversed', () => {
    const { panels, seams } = createSimpleTop();
    const seam = seams[2]!;
    const connectors = (reversed: boolean): Array<[number, number]> => {
      const { seamLines, stitchesU32, panelIds } = buildGarmentMesh(
        panels, [{ ...seam, reversed }], DEFAULT_FABRICS, 3,
      );
      const stitched = new Set<string>();
      for (let i = 0; i < stitchesU32.length; i += 2) stitched.add(`${stitchesU32[i]}:${stitchesU32[i + 1]}`);
      const out: Array<[number, number]> = [];
      for (let i = 0; i < seamLines.length; i += 3) {
        if (seamLines[i + 2]! >>> 24 === 0xff) continue;
        const [a, b] = [seamLines[i]!, seamLines[i + 1]!];
        expect(panelIds[a]).not.toBe(panelIds[b]);
        expect(stitched.has(`${a}:${b}`)).toBe(true);
        out.push([a, b]);
      }
      return out;
    };

    const plain = connectors(false);
    const reversed = connectors(true);
    expect(plain).toHaveLength(5);
    expect(reversed.map(([a]) => a)).toEqual(plain.map(([a]) => a));
    expect(reversed.map(([, b]) => b)).toEqual(plain.map(([, b]) => b).reverse());
  });

  it.each([
    ['3.0cm', 3.0],
    ['2.2cm', 2.2],
  ])('produces a finite, well-formed solver mesh at %s', (_label, stepCm) => {
    const { panels, seams } = createBodiceALineDress();
    const mesh = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, stepCm);

    expect(mesh.numVerts).toBeGreaterThan(0);
    expect(mesh.numFaces).toBeGreaterThan(0);
    expect(mesh.numHinges).toBeGreaterThan(0);
    expect(mesh.numStitches).toBeGreaterThan(0);

    expect(mesh.positions).toHaveLength(mesh.numVerts * 4);
    expect(mesh.dmInv).toHaveLength(mesh.numFaces * 4);
    expect(mesh.faceArea).toHaveLength(mesh.numFaces);
    expect(mesh.vertexMass).toHaveLength(mesh.numVerts);
    expect(mesh.hingeWeightF32).toHaveLength(Math.max(mesh.numHinges, 1));
    expect(mesh.hingesU32).toHaveLength(Math.max(mesh.numHinges, 1) * 4);
    expect(mesh.stitchesU32).toHaveLength(Math.max(mesh.numStitches, 1) * 2);
    expect(mesh.facesU32).toHaveLength(mesh.numFaces * 4);
    expect(mesh.indexBuffer).toHaveLength(mesh.numFaces * 3);

    // Every packed float the solver uploads must be finite.
    for (const value of mesh.positions) expect(Number.isFinite(value)).toBe(true);
    for (const value of mesh.dmInv) expect(Number.isFinite(value)).toBe(true);
    for (const value of mesh.faceArea) expect(Number.isFinite(value)).toBe(true);
    for (const value of mesh.vertexMass) expect(Number.isFinite(value)).toBe(true);
    for (const value of mesh.hingeWeightF32) expect(Number.isFinite(value)).toBe(true);

    // Rest-pose triangles need strictly positive areas and invertible dmInv.
    for (const area of mesh.faceArea) expect(area).toBeGreaterThan(0);
    for (let f = 0; f < mesh.numFaces; f += 1) {
      const det =
        mesh.dmInv[f * 4]! * mesh.dmInv[f * 4 + 3]! -
        mesh.dmInv[f * 4 + 1]! * mesh.dmInv[f * 4 + 2]!;
      expect(Number.isFinite(det)).toBe(true);
      expect(Math.abs(det)).toBeGreaterThan(0);
    }

    // Face indices must be in range.
    for (const index of mesh.indexBuffer) {
      expect(index).toBeLessThan(mesh.numVerts);
    }

    // Hinge endpoints must be in range.
    for (let h = 0; h < mesh.numHinges; h += 1) {
      for (let c = 0; c < 4; c += 1) {
        expect(mesh.hingesU32[h * 4 + c]!).toBeLessThan(mesh.numVerts);
      }
    }

    // CSR neighbour graph: monotone rowPtr bounded by the neighbour array.
    expect(mesh.rowPtr).toHaveLength(mesh.numVerts + 1);
    expect(mesh.rowPtr[0]).toBe(0);
    for (let v = 0; v < mesh.numVerts; v += 1) {
      expect(mesh.rowPtr[v + 1]!).toBeGreaterThanOrEqual(mesh.rowPtr[v]!);
      expect(mesh.rowPtr[v + 1]!).toBeLessThanOrEqual(mesh.neighbors.length);
    }
    expect(mesh.rowPtr[mesh.numVerts]).toBe(mesh.neighbors.length);
    for (const neighbor of mesh.neighbors) {
      expect(neighbor).toBeLessThan(mesh.numVerts);
    }

    // CSR element graph: monotone vertElemPtr bounded by vertElemSlots, and
    // every written slot points inside the combined face + hinge + stitch pool.
    const slotCount =
      mesh.numFaces * 3 + mesh.numHinges * 4 + mesh.numStitches * 2;
    expect(mesh.vertElemPtr).toHaveLength(mesh.numVerts + 1);
    expect(mesh.vertElemPtr[0]).toBe(0);
    for (let v = 0; v < mesh.numVerts; v += 1) {
      expect(mesh.vertElemPtr[v + 1]!).toBeGreaterThanOrEqual(mesh.vertElemPtr[v]!);
      expect(mesh.vertElemPtr[v + 1]!).toBeLessThanOrEqual(mesh.vertElemSlots.length);
    }
    expect(mesh.vertElemPtr[mesh.numVerts]).toBeLessThanOrEqual(mesh.vertElemSlots.length);
    for (const slot of mesh.vertElemSlots) {
      expect(slot).toBeLessThan(slotCount);
    }

    // Stitch pairs must reference real vertices on different rows.
    for (let s = 0; s < mesh.numStitches; s += 1) {
      const a = mesh.stitchesU32[s * 2]!;
      const b = mesh.stitchesU32[s * 2 + 1]!;
      expect(a).toBeLessThan(mesh.numVerts);
      expect(b).toBeLessThan(mesh.numVerts);
      expect(a).not.toBe(b);
    }
  }, 30_000);
});

describe('SVG round-trip', () => {
  it('preserves panel count and centimetre bounding boxes', () => {
    const { panels } = createBodiceALineDress();

    const svg = exportPanelsToSvg(panels);
    expect(svg).toContain('<svg');

    const imported = importSvgToPanels(svg, FABRIC_ID);
    expect(imported).toHaveLength(panels.length);

    panels.forEach((original, index) => {
      const roundTripped = imported[index];
      expect(roundTripped, `missing imported panel at index ${index}`).toBeDefined();
      expect(roundTripped!.points.length).toBeGreaterThanOrEqual(3);

      const originalBox = bboxCm(original);
      const importedBox = bboxCm(roundTripped!);
      expect(importedBox.width).toBeCloseTo(originalBox.width, 2);
      expect(importedBox.height).toBeCloseTo(originalBox.height, 2);
    });
  });
});
