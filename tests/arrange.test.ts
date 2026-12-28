// Auto arrange: every piece back to its place on the mannequin that is there now.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { autoArrange } from '../src/pattern/arrange';
import { cutPiece } from '../src/pattern/cutPiece';
import { armPlacement } from '../src/pattern/onArm';
import { axisRotation, keepHome, movePlacement, NO_ROTATION } from '../src/pattern/placement';
import { createShortSleevedTop, createSleevedTop, createTrousers, PRESETS, STANDARD_ARM, STANDARD_LEG } from '../src/pattern/presets';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { getDefaultMeasurements, type AvatarGender } from '../src/sim/avatar';
import { parseAvatar } from '../src/sim/avatarLoader';
import { shapeBody } from '../src/sim/bodyShape';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { PatternPanel, Seam } from '../src/types';

type Garment = { panels: PatternPanel[]; seams: Seam[] };

const right = <T>(joints: T) => (joints as unknown as [number, number, number][]).map(([x, y, z]) => [-x, y, z]) as unknown as T;
const STANDARD = {
  arms: { 'left-arm': STANDARD_ARM, 'right-arm': right(STANDARD_ARM) },
  legs: { 'left-leg': STANDARD_LEG, 'right-leg': right(STANDARD_LEG) },
};

function body(gender: AvatarGender) {
  const file = readFileSync(`public/avatars/${gender}.bin`);
  const bytes = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer;
  const avatar = parseAvatar(gender, bytes, JSON.parse(readFileSync(`public/avatars/${gender}.rig.json`, 'utf8')));
  return shapeBody(avatar, getDefaultMeasurements(gender));
}

const positions = ({ panels, seams }: Garment) => buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 4).positions;
/** The largest distance between the same corners (m). */
function apart(a: ArrayLike<number>, b: ArrayLike<number>): number {
  expect(a.length).toBe(b.length);
  let most = 0;
  for (let i = 0; i < a.length; i++) if (i % 4 < 3) most = Math.max(most, Math.abs(a[i]! - b[i]!));
  return most;
}
function byHand(panel: PatternPanel): void {
  panel.placement = movePlacement(keepHome(panel.placement), { rotation: axisRotation(1, 0.7), pivot: [0.1, 0, 0], offset: [0.3, -0.2, 0.1] });
}
const find = ({ panels }: Garment, id: string) => panels.find((p) => p.id === id)!;

describe('auto arrange', () => {
  it.each(PRESETS.map((p) => [p.id, p] as const))('leaves %s as it is, and brings its pieces back after they were moved', (_, preset) => {
    const garment = preset.create();
    const before = positions(garment);
    autoArrange(garment, STANDARD);
    expect(apart(positions(garment), before)).toBeLessThan(0.0005);

    garment.panels.forEach(byHand);
    garment.panels.forEach(byHand);
    expect(apart(positions(garment), before)).toBeGreaterThan(0.1);
    autoArrange(garment, STANDARD);
    expect(apart(positions(garment), before)).toBeLessThan(0.0005);
    expect(garment.panels.some((p) => p.placement.home)).toBe(false);
  });

  it('puts sleeves and trouser legs on the male body', () => {
    const male = body('male');
    const top = createSleevedTop();
    autoArrange(top, male);
    for (const side of ['left', 'right'] as const) {
      const sleeve = find(top, `${side}-sleeve`);
      const zone = `${side}-arm` as const;
      expect(sleeve.placement.position).toEqual(armPlacement(sleeve, zone, male.arms[zone]).position);
    }
    const trousers = createTrousers();
    autoArrange(trousers, male);
    expect(find(trousers, 'front-left').placement.position.y).toBeCloseTo(male.legs['left-leg'][0][1] - 0.02, 3);
  });

  it('leaves locked pieces, and keeps the order', () => {
    const garment = createSleevedTop();
    garment.panels.forEach(byHand);
    find(garment, 'left-sleeve').locked = true;
    const { position } = find(garment, 'left-sleeve').placement;
    const order = garment.panels.map((p) => p.id);
    autoArrange(garment, STANDARD);
    expect(find(garment, 'left-sleeve').placement.position).toEqual(position);
    expect(garment.panels.map((p) => p.id)).toEqual(order);
  });

  it('puts a cuff at the end of its sleeve', () => {
    const garment = createShortSleevedTop();
    const sleeve = find(garment, 'left-sleeve');
    const width = Math.abs(sleeve.points[1]!.x);
    const cuff: PatternPanel = {
      ...sleeve,
      id: 'cuff',
      points: [{ x: -width, y: -3 }, { x: width, y: -3 }, { x: width, y: 3 }, { x: -width, y: 3 }],
    };
    cuff.placement = armPlacement(cuff, 'left-arm', STANDARD_ARM);
    garment.panels.unshift(cuff);
    const seam = (panelA: string, edgeA: number, panelB: string, edgeB: number): Seam => ({ id: `${panelA}${edgeA}`, panelA, edgeA, panelB, edgeB, reversed: true });
    garment.seams.push(seam('cuff', 1, 'cuff', 3), seam('cuff', 2, 'left-sleeve', 0));
    const seamGap = () => {
      const mesh = buildGarmentMesh(garment.panels, garment.seams, DEFAULT_FABRICS, 3);
      const cuffAt = garment.panels.indexOf(cuff);
      const sleeveAt = garment.panels.indexOf(sleeve);
      let most = 0;
      for (let s = 0; s < mesh.numStitches; s++) {
        const [a, b] = [mesh.stitchesU32[s * 2]!, mesh.stitchesU32[s * 2 + 1]!];
        const pieces = [mesh.panelIds[a], mesh.panelIds[b]];
        if (!pieces.includes(cuffAt) || !pieces.includes(sleeveAt)) continue;
        most = Math.max(most, Math.hypot(...[0, 1, 2].map((k) => mesh.positions[a * 4 + k]! - mesh.positions[b * 4 + k]!)));
      }
      return most;
    };
    expect(seamGap()).toBeGreaterThan(0.15);
    autoArrange(garment, STANDARD);
    expect(seamGap()).toBeLessThan(0.02);
    autoArrange(garment, STANDARD); // and stays there
    expect(seamGap()).toBeLessThan(0.02);
  });

  it('keeps the halves of a cut sleeve together', () => {
    const top = createSleevedTop();
    const line = { points: [{ x: -13.5, y: -20 }, { x: 13.5, y: -20 }] };
    const sleeve = find(top, 'left-sleeve');
    sleeve.lines = [line];
    let id = 0;
    const cut = cutPiece(top, sleeve, line, true, (prefix) => `${prefix}-${(id += 1)}`)!;
    const before = positions(cut);
    const halves = cut.panels.filter((p) => p.placement.wrap?.whole);
    expect(halves).toHaveLength(2);
    byHand(halves[1]!);
    autoArrange(cut, STANDARD);
    expect(apart(positions(cut), before)).toBeLessThan(0.0005);
  });

  it('is saved with where a piece came from', () => {
    const garment = createSleevedTop();
    byHand(garment.panels[0]!);
    const project = { ...garment, name: 'Test', fabrics: DEFAULT_FABRICS, selectedPanelId: null };
    const read = parseProjectJson(serializeProject(project))!;
    expect(read.panels[0]!.placement.home).toMatchObject({ position: garment.panels[0]!.placement.home!.position, rotationY: 0 });
  });

  it('brings back pieces that were moved before the app remembered where from', () => {
    const garment = PRESETS.find((p) => p.id === 'pleated-skirt')!.create();
    const { y } = find(garment, 'band-front').placement.position;
    byHand(find(garment, 'band-front'));
    delete find(garment, 'band-front').placement.home;
    autoArrange(garment, STANDARD);
    const { position, rotationY } = find(garment, 'band-front').placement;
    expect([position.x, rotationY]).toEqual([0, 0]);
    expect(position.y).toBeCloseTo(y, 1);
    expect(position.z).toBeGreaterThan(0);
  });

  it('remembers only the first place', () => {
    const [front] = createSleevedTop().panels as [PatternPanel];
    const home = { ...front.placement.position };
    for (let i = 0; i < 2; i++) front.placement = movePlacement(keepHome(front.placement), { rotation: NO_ROTATION, pivot: [0, 0, 0], offset: [0, 0.1, 0] });
    expect(front.placement.home?.position).toEqual(home);
  });
});
