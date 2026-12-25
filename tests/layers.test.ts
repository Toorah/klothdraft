import { describe, expect, it } from 'vitest';
import { groupLayers, hasFlag, layerTree, moveLayer, stepSpot, tidyLayers, ungroupLayers, wornPieces, type LayerNode } from '../src/pattern/layers';
import { PRESETS } from '../src/pattern/presets';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { decodeShareHash, encodeShareHash } from '../src/project/shareLink';
import type { GarmentProject, PatternPanel } from '../src/types';

/** A project whose pieces are called by these letters, from the bottom layer up. */
function project(letters: string): GarmentProject {
  const [model] = PRESETS[0]!.create().panels;
  const panels = [...letters].map((id): PatternPanel => ({ ...structuredClone(model!), id, name: id }));
  return { name: 'Test', panels, seams: [], fabrics: DEFAULT_FABRICS, selectedPanelId: null };
}
/** The layers from the bottom up, groups in brackets. */
const text = (p: GarmentProject): string => {
  const write = (nodes: LayerNode[]): string => nodes.map((n) => (n.children ? `(${write(n.children)})` : n.id)).join('');
  return write(layerTree(p));
};
const open = () => true;

describe('layers', () => {
  it('groups pieces at the place of the top one, also inside another group', () => {
    const p = project('abcde');
    groupLayers(p, ['a', 'c'], 'g');
    expect(text(p)).toBe('b(ac)de');
    expect(p.panels.map((x) => x.id).join('')).toBe('bacde');
    groupLayers(p, ['a'], 'h');
    expect(text(p)).toBe('b((a)c)de');
    expect(p.groups!.map((g) => g.name)).toEqual(['Group 1', 'Group 2']);
    groupLayers(p, ['g'], 'i');
    expect(text(p)).toBe('b(((a)c))de');
  });

  it('moves pieces and whole groups, but no group into itself', () => {
    const p = project('abcde');
    groupLayers(p, ['a', 'b'], 'g');
    moveLayer(p, 'g', { at: 'above', id: 'd' });
    expect(text(p)).toBe('cd(ab)e');
    moveLayer(p, 'c', { at: 'in', id: 'g' });
    moveLayer(p, 'e', { at: 'below', id: 'b' });
    expect(text(p)).toBe('d(aebc)');
    moveLayer(p, 'c', { at: 'bottom' });
    expect(text(p)).toBe('cd(aeb)');
    moveLayer(p, 'g', { at: 'above', id: 'a' });
    moveLayer(p, 'g', { at: 'in', id: 'g' });
    expect(text(p)).toBe('cd(aeb)');
    for (const id of 'aeb') moveLayer(p, id, { at: 'bottom' });
    expect(text(p)).toBe('beacd');
    expect(p.groups).toBeUndefined();
  });

  it('steps through open groups and past closed ones', () => {
    const p = project('abc');
    groupLayers(p, ['b'], 'g');
    const steps = [];
    for (let spot; (spot = stepSpot(p, 'a', true, open)); ) {
      moveLayer(p, 'a', spot);
      steps.push(text(p));
    }
    expect(steps).toEqual(['(ab)c', '(ba)c', '(b)ac', '(b)ca']);
    for (let spot; (spot = stepSpot(p, 'a', false, open)); ) {
      moveLayer(p, 'a', spot);
      steps.push(text(p));
    }
    expect(steps.slice(4)).toEqual(['(b)ac', '(ba)c', '(ab)c', 'a(b)c']);
    moveLayer(p, 'a', stepSpot(p, 'a', true, () => false)!);
    expect(text(p)).toBe('(b)ac');
    groupLayers(p, ['a'], 'h');
    expect(stepSpot(p, 'h', false, open)).toEqual({ at: 'below', id: 'g' });
  });

  it('puts a new copy with its group, and drops groups that are gone', () => {
    const p = project('abcd');
    groupLayers(p, ['a', 'b'], 'g');
    p.panels.push({ ...p.panels[0]!, id: 'e' });
    p.panels[2]!.group = 'gone';
    tidyLayers(p);
    expect(text(p)).toBe('(abe)cd');
    expect(p.panels[3]!.group).toBeUndefined();
  });

  it('passes the switches of a group on to its pieces, also when it is ungrouped', () => {
    const p = project('abc');
    groupLayers(p, ['a', 'b'], 'g');
    groupLayers(p, ['g'], 'h');
    p.groups!.find((g) => g.id === 'h')!.off = true;
    p.groups!.find((g) => g.id === 'h')!.locked = true;
    expect(wornPieces(p).map((x) => x.id)).toEqual(['c']);
    ungroupLayers(p, 'h');
    expect(text(p)).toBe('(ab)c');
    ungroupLayers(p, 'g');
    expect(p.panels.map((x) => !!x.off)).toEqual([true, true, false]);
    expect(p.panels.map((x) => hasFlag(p, x, 'locked'))).toEqual([true, true, false]);
  });

  it('survives groups that contain each other', () => {
    const p = project('ab');
    p.groups = [{ id: 'g', name: 'g', parent: 'h' }, { id: 'h', name: 'h', parent: 'g' }];
    p.panels[0]!.group = 'g';
    tidyLayers(p);
    expect(text(p)).toBe('((a))b');
    expect(p.groups!.find((g) => !g.parent)).toBeDefined();
  });

  it('are kept in files and links', async () => {
    const p = project('abc');
    groupLayers(p, ['a', 'b'], 'group-1');
    groupLayers(p, ['group-1'], 'group-2');
    p.groups![0]!.hidden = true;
    p.panels[2]!.off = true;
    p.panels[1]!.locked = true;
    const file = parseProjectJson(serializeProject(p))!;
    expect(file.groups).toEqual(p.groups);
    const layer = ({ id, group, off, hidden, locked }: PatternPanel) => ({ id, group, off, hidden, locked });
    expect(file.panels.map(layer)).toEqual(p.panels.map(layer));
    const link = (await decodeShareHash(await encodeShareHash(p)))!;
    expect(text(link).replace(/[^()]/g, '')).toBe('(())');
    expect(link.panels.map((x) => [x.off, x.locked, hasFlag(link, x, 'hidden')])).toEqual([
      [undefined, undefined, true], [undefined, true, true], [true, undefined, false],
    ]);
  });
});
