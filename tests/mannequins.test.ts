import { beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { createSimpleTop } from '../src/pattern/presets';
import { deleteMannequin, listMannequins, MANNEQUINS_KEY, putMannequin, sameMannequin } from '../src/project/mannequins';
import { serializeProject } from '../src/project/storage';

const store = new Map<string, string>();
vi.stubGlobal('localStorage', {
  getItem: (key: string) => store.get(key) ?? null,
  setItem: (key: string, value: string) => void store.set(key, value),
});
beforeEach(() => store.clear());

const sizes = { bustCm: 90, waistCm: 70, hipCm: 100, heightCm: 170 };
const first = { name: 'First', gender: 'female', measurements: { ...sizes, neckCm: 35, figure: { seat: 20 } } } as const;
const second = { name: 'Second', gender: 'male', measurements: sizes } as const;

it('keeps mannequins with all their sizes, in order of their names', () => {
  expect(putMannequin(second)).toBe(true);
  expect(putMannequin(first)).toBe(true);
  expect(listMannequins()).toEqual([first, second]);
});

it('replaces the one that has the name, and deletes', () => {
  putMannequin(first);
  putMannequin({ ...first, measurements: sizes });
  expect(listMannequins()).toEqual([{ ...first, measurements: sizes }]);
  deleteMannequin('First');
  expect(listMannequins()).toEqual([]);
});

it('knows when a pattern has the sizes of a mannequin', () => {
  expect(sameMannequin(first, { gender: 'female', measurements: { figure: { seat: 20 }, neckCm: 35, ...sizes } })).toBe(true);
  expect(sameMannequin(first, { gender: 'female', measurements: sizes })).toBe(false);
  expect(sameMannequin(second, { gender: 'female', measurements: sizes })).toBe(false);
});

it('leaves out what it cannot read', () => {
  store.set(MANNEQUINS_KEY, JSON.stringify([null, { name: 'No sizes' }, { ...second, measurements: { bustCm: 'x' } }, second]));
  expect(listMannequins()).toEqual([second]);
  store.set(MANNEQUINS_KEY, '{');
  expect(listMannequins()).toEqual([]);
});

it('puts neither the list nor a name into a project', () => {
  putMannequin(first);
  const { panels, seams } = createSimpleTop();
  const text = serializeProject({ name: 'Top', panels, seams, fabrics: DEFAULT_FABRICS, selectedPanelId: null, measurements: first.measurements });
  expect(text).not.toContain('First');
});
