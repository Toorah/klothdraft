import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createBodiceALineDress, createPillow } from '../src/pattern/presets';
import { closedShapes } from '../src/pattern/pressure';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { decodeFromDevice, decodeShareHash, encodeForDevice, encodeShareHash } from '../src/project/shareLink';
import { parseProjectJson, serializeProject } from '../src/project/storage';

type Pattern = ReturnType<typeof createPillow>;
const shapes = ({ panels, seams }: Pattern) => closedShapes(panels, seams).length;
const pillow = (change: (p: Pattern) => void) => {
  const made = createPillow();
  change(made);
  return made;
};
/** The outward side of the faces of each piece; a piece never mixes them. */
const sides = ({ panels, seams }: Pattern) => {
  const mesh = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 5);
  return panels.map((_, i) => {
    const found = new Set(Array.from(mesh.faceOutward).filter((_, f) => mesh.panelIds[mesh.facesU32[f * 4]!] === i));
    expect(found.size).toBe(1);
    return [...found][0];
  });
};

describe('closed shapes', () => {
  it('finds a pillow, but no garment with openings', () => {
    expect(shapes(createPillow())).toBe(1);
    expect(shapes(createBodiceALineDress())).toBe(0);
    expect(sides(createBodiceALineDress())).toEqual([0, 0, 0, 0]);
  });

  it('is not closed with an unsewn edge, a hole or an open zipper', () => {
    expect(shapes(pillow((p) => p.seams.pop()))).toBe(0);
    const line = { points: [{ x: -5, y: -5 }, { x: 5, y: -5 }, { x: 0, y: 5 }], closed: true };
    expect(shapes(pillow((p) => { p.panels[0]!.lines = [{ ...line, cut: 'hole' }]; }))).toBe(0);
    expect(shapes(pillow((p) => { p.seams[0]!.zip = { from: 'start', opening: 1 }; }))).toBe(1);
    expect(shapes(pillow((p) => Object.assign(p.seams[0]!, { zip: { from: 'start', opening: 1 }, open: true })))).toBe(0);
  });

  it('finds a single piece folded and sewn to itself', () => {
    const folded = pillow((p) => {
      p.panels.pop();
      const id = p.panels[0]!.id;
      p.seams = [[0, 1], [2, 3]].map(([edgeA, edgeB]) => ({ id: `fold-${edgeA}`, panelA: id, edgeA: edgeA!, panelB: id, edgeB: edgeB!, reversed: true }));
    });
    expect(shapes(folded)).toBe(1);
    expect(sides(folded)[0]).not.toBe(0);
  });

  it('is not closed when one seam is twisted', () => {
    expect(shapes(pillow((p) => { p.seams[1]!.reversed = false; }))).toBe(0);
  });
});

describe('outward side', () => {
  it('is the front of both pieces when they face away from each other', () => {
    expect(sides(createPillow())).toEqual([1, 1]);
  });

  it('is the back of both when they face each other', () => {
    expect(sides(pillow((p) => {
      const [top, bottom] = p.panels;
      [top!.placement.position.y, bottom!.placement.position.y] = [bottom!.placement.position.y, top!.placement.position.y];
    }))).toEqual([-1, -1]);
  });

  it('differs when a copy lies on top facing the same way, also if its outline runs the other way', () => {
    const stacked = () => pillow((p) => {
      const [bottom, top] = p.panels;
      top!.placement = { ...bottom!.placement };
      for (const seam of p.seams) Object.assign(seam, { edgeB: seam.edgeA, reversed: false });
    });
    expect(sides(stacked())).toEqual([-1, 1]);
    const other = stacked();
    other.panels[1]!.points.reverse(); // edge i now runs between the corners of edge 2 - i
    for (const seam of other.seams) Object.assign(seam, { edgeB: (6 - seam.edgeA) % 4, reversed: true });
    expect(sides(other)).toEqual([-1, 1]);
  });
});

it('keeps the pressure and a hidden mannequin in saved files, share links and what a linked tablet sends', async () => {
  const project = { ...createPillow(), name: 'Pillow', fabrics: DEFAULT_FABRICS, selectedPanelId: null, pressure: 12, hideBody: true };
  expect(parseProjectJson(serializeProject(project))).toMatchObject({ pressure: 12, hideBody: true });
  expect(await decodeShareHash(await encodeShareHash(project))).toMatchObject({ pressure: 12, hideBody: true });
  expect(await decodeFromDevice(await encodeForDevice(project))).toMatchObject({ pressure: 12, hideBody: true });
});
