import { describe, expect, it } from 'vitest';
import { createBodiceALineDress } from '../src/pattern/presets';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { getDefaultMeasurements } from '../src/sim/avatar';
import { parseProjectJson, parseTabsJson, serializeProject, serializeTabs } from '../src/project/storage';
import type { GarmentProject } from '../src/types';

describe('project storage', () => {
  it('round-trips a full GarmentProject through serializeProject / parseProjectJson', () => {
    const dress = createBodiceALineDress();
    const project: GarmentProject = {
      name: 'Christmas Dress',
      panels: dress.panels,
      seams: dress.seams,
      fabrics: DEFAULT_FABRICS,
      selectedPanelId: dress.panels[0]?.id ?? null,
      avatarGender: 'female',
      measurements: getDefaultMeasurements('female'),
    };
    const json = serializeProject(project);
    const restored = parseProjectJson(json);
    expect(restored).not.toBeNull();
    expect(restored!.name).toBe('Christmas Dress');
    expect(restored!.panels.length).toBe(4);
    expect(restored!.seams.length).toBe(dress.seams.length);
    expect(restored!.fabrics.length).toBe(DEFAULT_FABRICS.length);
    expect(restored!.measurements?.waistCm).toBe(68);
  });

  it('returns null gracefully on invalid JSON or bad schema', () => {
    expect(parseProjectJson('not json')).toBeNull();
    expect(parseProjectJson('{}')).toBeNull();
    expect(parseProjectJson('{"panels":"bad","seams":[],"fabrics":[]}')).toBeNull();
  });
});

describe('open tabs', () => {
  const open = (name: string, fabricId: string, fileId?: string): GarmentProject => {
    const { panels, seams } = createBodiceALineDress();
    for (const panel of panels) panel.fabricId = fabricId;
    const reference = { fileId: fileId!, name: 'r.pdf', page: 1, pageCount: 1, pageWidth: 20, pageHeight: 30, scale: 1, x: 0, y: 0, hidden: false };
    return { name, panels, seams, fabrics: library, selectedPanelId: null, reference: fileId ? reference : undefined };
  };
  const added = ['own-a', 'own-b', 'unused'].map((id) => ({ ...DEFAULT_FABRICS[0]!, id }));
  const library = [...DEFAULT_FABRICS, ...added];
  const projects = [open('A', 'own-a', 'ref-a'), open('B', 'own-b'), open('C', 'own-a', 'ref-c')];

  it('come back in order, each with its own reference, and the same one active', () => {
    for (const activeIndex of [0, 1, 2]) {
      const restored = parseTabsJson(serializeTabs({ projects, activeIndex }))!;
      expect(restored.activeIndex).toBe(activeIndex);
      expect(restored.projects.map((p) => p.name)).toEqual(['A', 'B', 'C']);
      expect(restored.projects.map((p) => p.reference?.fileId)).toEqual(['ref-a', undefined, 'ref-c']);
      expect(restored.projects.map((p) => p.panels)).toEqual(projects.map((p) => parseProjectJson(serializeProject(p))!.panels));
    }
  });

  it('share one list of the fabrics that any of them uses', () => {
    const restored = parseTabsJson(serializeTabs({ projects, activeIndex: 1 }))!;
    const ids = [...DEFAULT_FABRICS.map((f) => f.id), 'own-a', 'own-b'];
    for (const project of restored.projects) expect(project.fabrics.map((f) => f.id)).toEqual(ids);
  });

  it('open an autosave that holds a single project', () => {
    const restored = parseTabsJson(serializeProject(projects[0]!))!;
    expect(restored.activeIndex).toBe(0);
    expect(restored.projects.map((p) => p.name)).toEqual(['A']);
    expect(restored.projects[0]!.reference?.fileId).toBe('ref-a');
  });

  it('leave out a damaged tab and keep the others', () => {
    const doc = JSON.parse(serializeTabs({ projects, activeIndex: 2 }));
    doc.tabs[0].panels = 'bad';
    const restored = parseTabsJson(JSON.stringify(doc))!;
    expect(restored.projects.map((p) => p.name)).toEqual(['B', 'C']);
    expect(restored.activeIndex).toBe(1);
  });
});
