import { beforeEach, describe, expect, it, vi } from 'vitest';
import { addFabricCopy, adoptProjectFabrics, FALLBACK_FABRIC_ID, followLinkedFabrics, LIBRARY_KEY, loadLibrary, saveLibrary } from '../src/fabric/library';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createSimpleTop } from '../src/pattern/presets';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import type { FabricPreset, GarmentProject } from '../src/types';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
});

function projectWith(fabrics: FabricPreset[], fabricId: string): GarmentProject {
  const { panels, seams } = createSimpleTop();
  for (const panel of panels) panel.fabricId = fabricId;
  return { name: 'Top', panels, seams, fabrics, selectedPanelId: null };
}
const reopen = (project: GarmentProject) => parseProjectJson(serializeProject(project))!;

describe('fabric library', () => {
  beforeEach(() => store.clear());

  it('keeps added fabrics across a reload, after the built-in ones', () => {
    const library = loadLibrary();
    expect(library).toHaveLength(DEFAULT_FABRICS.length);
    expect(library[0]!.id).toBe(FALLBACK_FABRIC_ID);
    const linen = addFabricCopy(library, library[0]!, 'Blue linen');
    linen.density = 0.2;
    expect(saveLibrary(library)).toBe(true);
    expect(loadLibrary().at(-1)).toEqual(linen);
    expect(DEFAULT_FABRICS.find((f) => f.id === FALLBACK_FABRIC_ID)!.density).toBe(0.14);
  });

  it('gives copies unique names and ids', () => {
    const library = loadLibrary();
    const a = addFabricCopy(library, library[0]!, 'New fabric');
    const b = addFabricCopy(library, library[0]!, 'New fabric');
    expect(b.name).toBe('New fabric 2');
    expect(a.id).not.toBe(b.id);
  });

  it('keeps embedded photos but not photos on another server', () => {
    const library = loadLibrary();
    const embedded = addFabricCopy(library, library[0]!, 'Embedded');
    embedded.textureUrl = 'data:image/jpeg;base64,AAAA';
    const remote = addFabricCopy(library, library[0]!, 'Remote');
    remote.textureUrl = 'https://example.com/photo.jpg';
    saveLibrary(library);
    expect(loadLibrary().slice(-2).map((f) => f.textureUrl)).toEqual([embedded.textureUrl, undefined]);
    expect(reopen(projectWith(library, remote.id)).fabrics.at(-1)).toMatchObject({ name: 'Remote' });
    expect(reopen(projectWith(library, remote.id)).fabrics.at(-1)!.textureUrl).toBeUndefined();
  });

  it('skips a damaged entry without losing the others', () => {
    const library = loadLibrary();
    const good = addFabricCopy(library, library[0]!, 'Good');
    store.set(LIBRARY_KEY, JSON.stringify([{ id: 'broken' }, good]));
    expect(loadLibrary().at(-1)!.name).toBe('Good');
    store.set(LIBRARY_KEY, 'not json');
    expect(loadLibrary()).toHaveLength(DEFAULT_FABRICS.length);
  });

  it('saves only the added fabrics a project uses, and restores them on another device', () => {
    const library = loadLibrary();
    const used = addFabricCopy(library, library[0]!, 'Used');
    addFabricCopy(library, library[0]!, 'Unused');
    const file = reopen(projectWith(library, used.id));
    expect(file.fabrics.map((f) => f.name)).not.toContain('Unused');

    const other = loadLibrary();
    expect(adoptProjectFabrics(file, other)).toEqual([]);
    expect(other.at(-1)).toEqual(used);
    expect(file.panels[0]!.fabricId).toBe(used.id);
    expect(file.fabrics).toBe(other);
  });

  it('keeps the current version of a known fabric and reports the difference', () => {
    const library = loadLibrary();
    const mine = addFabricCopy(library, library[0]!, 'Mine');
    const file = reopen(projectWith(library, mine.id));
    mine.density = 0.3;
    expect(adoptProjectFabrics(file, library)).toEqual(['Mine']);
    expect(library.filter((f) => f.id === mine.id)).toEqual([mine]);
  });

  it('turns an altered built-in fabric of an older project into one added fabric', () => {
    const altered = loadLibrary();
    altered[0]!.density = 0.33;
    const library = loadLibrary();
    const project = projectWith(altered, FALLBACK_FABRIC_ID);
    for (const file of [reopen(project), reopen(project)]) {
      adoptProjectFabrics(file, library);
      const worn = library.find((f) => f.id === file.panels[0]!.fabricId)!;
      expect(worn.density).toBe(0.33);
      expect(worn.id).not.toBe(FALLBACK_FABRIC_ID);
    }
    expect(library).toHaveLength(DEFAULT_FABRICS.length + 1);
    expect(library[0]!.density).toBe(0.14);
  });

  it('follows the fabrics of a linked tablet without touching its own', () => {
    const library = loadLibrary();
    const mine = addFabricCopy(library, library[0]!, 'Mine');
    const count = library.length;
    const fromTablet = (density: number) => {
      const project = projectWith([{ ...mine, density }], mine.id);
      const changed = followLinkedFabrics(project, library);
      return { changed, worn: library.find((f) => f.id === project.panels[0]!.fabricId)! };
    };
    expect(fromTablet(0.3)).toMatchObject({ changed: true, worn: { density: 0.3 } });
    expect(fromTablet(0.3).changed).toBe(false);
    expect(fromTablet(0.4)).toMatchObject({ changed: true, worn: { density: 0.4 } });
    expect(mine.density).toBe(library[0]!.density);
    expect(library).toHaveLength(count + 1);
  });
});
