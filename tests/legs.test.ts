// Pieces on the legs, for trousers.
import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { mirrorPlacement, placeTwin } from '../src/pattern/mirrorLink';
import { crotchPoints, keepLegsApart, legPlacement, type Leg } from '../src/pattern/onLeg';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { PanelPlacement, PatternPanel, Seam } from '../src/types';
import { legPiece, putOnLegs, trousers } from './fixtures/trousers';

const LEFT: Leg = [[0.1, -0.25, -0.03], [0.13, -0.52, -0.01], [0.16, -0.9, -0.02]];
const legs = { 'left-leg': LEFT, 'right-leg': LEFT.map(([x, y, z]) => [-x, y, z]) as unknown as Leg };
const CROTCH = LEFT[0][1] - 0.02;

function dressed(kind: 'one' | 'two') {
  const garment = trousers(kind);
  putOnLegs(garment, legs);
  const mesh = buildGarmentMesh(garment.panels, garment.seams, DEFAULT_FABRICS, 3);
  const corners = (id: string) =>
    Array.from({ length: mesh.numVerts }, (_, v) => v)
      .filter((v) => garment.panels[mesh.panelIds[v]!]!.id === id)
      .map((v) => [mesh.positions[v * 4]!, mesh.positions[v * 4 + 1]!, mesh.positions[v * 4 + 2]!] as const);
  return { ...garment, mesh, corners };
}
const range = (values: number[]) => [Math.min(...values), Math.max(...values)] as const;
const bare = (points: PatternPanel['points']) => legPiece('piece-left', points, 'left');
const rectangle = (width: number, height: number) =>
  bare([{ x: -width / 2, y: 0 }, { x: width / 2, y: 0 }, { x: width / 2, y: height }, { x: -width / 2, y: height }]);

describe('a piece on a leg', () => {
  it('finds the crotch of trousers, and none on a plain piece', () => {
    const [front, back] = trousers('two').panels as [PatternPanel, PatternPanel];
    expect(crotchPoints(front)).toMatchObject([{ x: -5, y: 0 }]);
    expect(crotchPoints(back)).toMatchObject([{ x: 9, y: 0 }]);
    expect(crotchPoints(trousers('one').panels[1]!)).toMatchObject([{ x: -33, y: 0 }, { x: 29, y: 0 }]);
    expect(crotchPoints(rectangle(40, 80))).toEqual([]);
  });

  it('puts a front and a back piece on either side of the leg, clear of the other leg', () => {
    const { corners, mesh, panels } = dressed('two');
    expect(range(corners('front-left').map((p) => p[2]))[0]).toBeGreaterThan(range(corners('back-left').map((p) => p[2]))[1]);
    for (const piece of ['front', 'back']) {
      expect(range(corners(`${piece}-left`).map((p) => p[0]))[0]).toBeGreaterThan(0);
      expect(range(corners(`${piece}-right`).map((p) => p[0]))[1]).toBeLessThan(0);
      // 70 cm of trousers below the crotch.
      expect(range(corners(`${piece}-left`).map((p) => p[1]))[0]).toBeCloseTo(CROTCH - 0.7, 3);
    }
    // Sewn edges lie opposite each other, not crossed over the leg.
    for (let s = 0; s < mesh.numStitches; s++) {
      const [a, b] = [mesh.stitchesU32[s * 2]! * 4, mesh.stitchesU32[s * 2 + 1]! * 4];
      expect(Math.hypot(...[0, 1, 2].map((k) => mesh.positions[a + k]! - mesh.positions[b + k]!))).toBeLessThan(0.25);
    }
    expect(panels.map((p) => p.placement.zone)).toEqual(['left-leg', 'left-leg', 'right-leg', 'right-leg']);
  });

  it('is clear of the other leg without its curve too', () => {
    const garment = trousers('two');
    const [front] = garment.panels as [PatternPanel];
    const innermost = () => {
      const { positions, numVerts } = buildGarmentMesh([front], [], DEFAULT_FABRICS, 3);
      return Math.min(...Array.from({ length: numVerts }, (_, v) => positions[v * 4]!));
    };
    // Turned off before the leg is chosen, and after.
    front.placement.flat = true;
    front.placement = legPlacement(front, 'left-leg', LEFT, garment);
    expect(innermost()).toBeCloseTo(0.01, 3);
    const flat = structuredClone(front.placement);
    delete front.placement.flat;
    keepLegsApart(front, garment.seams, LEFT);
    expect(front.placement.position.x).toBeLessThan(flat.position.x - 0.01);
    front.placement.flat = true;
    keepLegsApart(front, garment.seams, LEFT);
    expect(front.placement).toEqual(flat);
    const byHand = { ...flat, moved: true, position: { x: 0.05, y: 0, z: 0.2 } };
    front.placement = structuredClone(byHand);
    keepLegsApart(front, garment.seams, LEFT);
    expect(front.placement).toEqual(byHand);
  });

  it('goes behind the leg if it was on the back, whichever piece comes first', () => {
    const garment = trousers('two');
    const [front, back] = garment.panels as [PatternPanel, PatternPanel];
    back.placement = { ...back.placement, zone: 'back', rotationY: Math.PI };
    back.placement = legPlacement(back, 'left-leg', LEFT, garment);
    front.placement = legPlacement(front, 'left-leg', LEFT, garment);
    expect(back.placement.position.z).toBeLessThan(-0.1);
    expect(front.placement.position.z).toBeGreaterThan(0.1);
    // It stays behind on the other leg.
    expect(legPlacement(back, 'right-leg', legs['right-leg'], garment).position.z).toBeLessThan(-0.1);
  });

  it('leaves a pocket in front of a trouser leg', () => {
    const garment = trousers('two');
    const pocket = rectangle(12, 14);
    garment.panels = [garment.panels[0]!, pocket];
    putOnLegs(garment, legs);
    expect(pocket.placement.rotationY).toBe(0);
  });

  it('puts one piece all around the leg, with the inside leg seam between the legs', () => {
    const { corners, mesh, panels } = dressed('one');
    for (const [, knee, ankle] of [LEFT]) {
      const middle = [0, 1, 2].map((k) => (knee[k]! + ankle[k]!) / 2);
      const around = corners('leg-left').filter((p) => Math.abs(p[1] - middle[1]!) < 0.03);
      const angles = around.map((p) => Math.atan2(p[2] - middle[2]!, p[0] - middle[0]!)).sort((a, b) => a - b);
      expect(angles[0]).toBeLessThan(-2.2);
      expect(angles.at(-1)).toBeGreaterThan(2.2);
      angles.slice(1).forEach((a, i) => expect(a - angles[i]!).toBeLessThan(0.8));
    }
    for (let s = 0; s < mesh.numStitches; s++) {
      const [a, b] = [mesh.stitchesU32[s * 2]!, mesh.stitchesU32[s * 2 + 1]!];
      if (mesh.panelIds[a] !== mesh.panelIds[b]) continue;
      expect(Math.hypot(...[0, 1, 2].map((k) => mesh.positions[a * 4 + k]! - mesh.positions[b * 4 + k]!))).toBeLessThan(0.1);
    }
    // The placement does not depend on whether the inside leg is sewn already.
    expect(legPlacement(panels[0]!, 'left-leg', LEFT, { panels, seams: [] })).toEqual(panels[0]!.placement);
  });

  it('starts a plain tube at the crotch, or higher if it would reach the floor', () => {
    const top = (height: number) => {
      const piece = rectangle(40, height);
      const seams: Seam[] = [{ id: 's', panelA: piece.id, edgeA: 1, panelB: piece.id, edgeB: 3, reversed: true }];
      piece.placement = legPlacement(piece, 'left-leg', LEFT, { panels: [piece], seams });
      const { positions, numVerts } = buildGarmentMesh([piece], seams, DEFAULT_FABRICS, 3);
      return Math.max(...Array.from({ length: numVerts }, (_, v) => positions[v * 4 + 1]!));
    };
    expect(top(40)).toBeCloseTo(CROTCH, 1);
    expect(top(90)).toBeGreaterThan(CROTCH + 0.15);
  });

  it.each(['one', 'two'] as const)('is the same on both sides and survives saving (%s)', (kind) => {
    const { panels, seams } = dressed(kind);
    const half = panels.length / 2;
    const near = (a: PanelPlacement, b: PanelPlacement) => {
      expect(a.zone).toBe(b.zone);
      for (const k of ['x', 'y', 'z'] as const) expect(a.position[k]).toBeCloseTo(b.position[k], 3);
      expect(Math.cos(a.rotationY - b.rotationY)).toBeCloseTo(1, 4);
    };
    for (let i = 0; i < half; i++) {
      near(mirrorPlacement(panels[i]!.placement), panels[i + half]!.placement);
      const [piece, twin] = structuredClone([panels[i]!, panels[i + half]!]) as [PatternPanel, PatternPanel];
      placeTwin(piece, twin);
      expect(piece.placement).toEqual(panels[i]!.placement);
      near(twin.placement, panels[i + half]!.placement);
    }
    const saved = parseProjectJson(serializeProject({ name: 'x', panels, seams, fabrics: DEFAULT_FABRICS, selectedPanelId: null }))!;
    expect(saved.panels.map((p) => p.placement)).toMatchObject(panels.map((p) => p.placement));
  });
});
