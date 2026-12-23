import { describe, expect, it } from 'vitest';
import { createBodiceALineDress } from '../src/pattern/presets';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { findTwin, mirrorEdge, mirrorPlacement, mirrorPoints, placeTwin, syncTwin } from '../src/pattern/mirrorLink';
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
