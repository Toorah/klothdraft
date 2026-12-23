import { describe, expect, it } from 'vitest';
import { createBodiceALineDress } from '../src/pattern/presets';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { findTwin, mirrorEdge, mirrorPlacement, mirrorPoints, placeTwin, syncTwin } from '../src/pattern/mirrorLink';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { bodyOutline, levelTurn, recenterPanel, turnPoints } from '../src/pattern/turn';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { PatternPanel } from '../src/types';

function linkedPair(): [PatternPanel, PatternPanel] {
  const [panel] = createBodiceALineDress().panels;
  const twin = structuredClone(panel!);
  twin.id = 'twin';
  twin.mirrorId = panel!.id;
  panel!.mirrorId = twin.id;
  syncTwin(panel!, twin);
  return [panel!, twin];
}

describe('linked mirrored pieces', () => {
  it('mirrors an outline so that mirroring twice restores it', () => {
    const [panel, twin] = linkedPair();
    expect(twin.points).not.toEqual(panel.points);
    const back = mirrorPoints(twin.points);
    back.forEach((p, i) => {
      expect(p.x).toBeCloseTo(panel.points[i]!.x);
      expect(p.outHandle?.x ?? null).toEqual(panel.points[i]!.outHandle?.x ?? null);
    });
  });

  it('maps each edge to the reflected edge', () => {
    const [panel, twin] = linkedPair();
    const n = panel.points.length;
    for (let e = 0; e < n; e += 1) {
      const m = mirrorEdge(e, n);
      expect(mirrorEdge(m, n)).toBe(e);
      expect(twin.points[m]!.x).toBeCloseTo(-panel.points[(e + 1) % n]!.x);
      expect(twin.points[m]!.y).toBeCloseTo(panel.points[(e + 1) % n]!.y);
    }
  });

  it('only counts mutual links', () => {
    const [panel, twin] = linkedPair();
    expect(findTwin([panel, twin], panel)).toBe(twin);
    const copy = { ...structuredClone(panel), id: 'copy' };
    expect(findTwin([panel, twin, copy], copy)).toBeUndefined();
    expect(findTwin([panel], panel)).toBeUndefined();
  });

  it('puts twins on opposite sides of the body', () => {
    const [panel, twin] = linkedPair();
    expect(mirrorPlacement({ ...panel.placement, zone: 'left' }).zone).toBe('right');
    panel.placement.position.x = 0;
    placeTwin(panel, twin);
    expect(panel.placement.position.x).toBeLessThan(-0.1);
    expect(twin.placement.position.x).toBeCloseTo(-panel.placement.position.x);
  });

  it('keeps the link through save and load', () => {
    const panels = linkedPair();
    const json = serializeProject({ name: 'x', panels, seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null });
    const restored = parseProjectJson(json)!;
    expect(findTwin(restored.panels, restored.panels[0])?.id).toBe('twin');
  });
});

describe('turning pieces', () => {
  const middle = (panel: PatternPanel) => ({ x: panel.points[0]!.x + 3, y: panel.points[0]!.y + 20 });

  it('recentres a piece without moving it on the table or the body', () => {
    const [panel] = linkedPair();
    panel.placement = { ...panel.placement, rotationY: 0.4, rotationX: 0.3, rotationZ: -0.7, curvature: 0 };
    const before = structuredClone(panel);
    recenterPanel(panel, middle(panel));
    const mesh = (p: PatternPanel) => [...buildGarmentMesh([p], [], DEFAULT_FABRICS).positions];
    expect(panel.points[2]!.x + panel.canvasOffset.x).toBeCloseTo(before.points[2]!.x + before.canvasOffset.x);
    expect(panel.points[2]!.y + panel.canvasOffset.y).toBeCloseTo(before.points[2]!.y + before.canvasOffset.y);
    const after = mesh(panel);
    mesh(before).slice(0, 40).forEach((v, i) => expect(after[i]).toBeCloseTo(v, 4));
  });

  it('leaves the linked piece as it is, and still carries outline edits over both ways', () => {
    const [panel, twin] = linkedPair();
    const untouched = structuredClone(twin.points);
    for (const [piece, angle] of [[panel, 0.6], [panel, -1.7]] as const) {
      piece.points = turnPoints(piece.points, angle);
      panel.mirrorTurn = twin.mirrorTurn = (panel.mirrorTurn ?? 0) + angle;
    }
    syncTwin(panel, twin);
    twin.points.forEach((p, i) => {
      expect(p.x).toBeCloseTo(untouched[i]!.x);
      expect(p.y).toBeCloseTo(untouched[i]!.y);
    });
    const turned = structuredClone(panel.points);
    syncTwin(twin, panel);
    panel.points.forEach((p, i) => expect(p.x).toBeCloseTo(turned[i]!.x));
  });

  it('finds the smallest turn that levels an edge', () => {
    expect(levelTurn({ x: 0, y: 0 }, { x: 10, y: 1 })).toBeCloseTo(-Math.atan(0.1));
    expect(levelTurn({ x: 0, y: 0 }, { x: -1, y: -10 })).toBeCloseTo(Math.atan(0.1));
    expect(levelTurn({ x: 0, y: 5 }, { x: 0, y: -5 })).toBeCloseTo(0);
  });

  it('keeps the turn of a linked pair through save and load', () => {
    const panels = linkedPair();
    panels[0].mirrorTurn = panels[1].mirrorTurn = 0.5;
    const json = serializeProject({ name: 'x', panels, seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null });
    expect(parseProjectJson(json)!.panels.map((p) => p.mirrorTurn)).toEqual([0.5, 0.5]);
  });
});

describe('2D turns and the body', () => {
  const positions = (p: PatternPanel) => [...buildGarmentMesh([p], [], DEFAULT_FABRICS).positions].slice(0, 80);

  it('keeps a turned piece where it is on the body once the turn is undone there', () => {
    const [panel] = linkedPair();
    const before = positions(panel);
    recenterPanel(panel, { x: 4, y: 18 });
    panel.points = turnPoints(panel.points, 0.8);
    panel.placement.turn = 0.8;
    recenterPanel(panel, { x: -2, y: 5 });
    positions(panel).forEach((v, i) => expect(v).toBeCloseTo(before[i]!, 4));
  });

  it('mirrors the turn and shift of a placement', () => {
    const [panel, twin] = linkedPair();
    panel.placement = { ...panel.placement, turn: 0.5, shift: { x: 3, y: 7 } };
    twin.placement = mirrorPlacement(panel.placement);
    const mirrored = mirrorPoints(bodyOutline(panel));
    bodyOutline(twin).forEach((p, i) => {
      expect(p.x).toBeCloseTo(mirrored[i]!.x);
      expect(p.y).toBeCloseTo(mirrored[i]!.y);
    });
  });

  it('keeps moved, turn and shift through save and load', () => {
    const [panel] = linkedPair();
    panel.placement = { ...panel.placement, moved: true, turn: 0.5, shift: { x: 3, y: 7 } };
    const json = serializeProject({ name: 'x', panels: [panel], seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null });
    expect(parseProjectJson(json)!.panels[0]!.placement).toMatchObject({ moved: true, turn: 0.5, shift: { x: 3, y: 7 } });
  });
});
