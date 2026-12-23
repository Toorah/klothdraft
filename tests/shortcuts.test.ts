import { describe, expect, it, vi } from 'vitest';

vi.stubGlobal('matchMedia', () => ({ matches: true }));
const { EDITOR_KEYS, SHORTCUTS, eventKeys } = await import('../src/ui/shortcuts');

const press = (key: string, mods: { shiftKey?: boolean; metaKey?: boolean; ctrlKey?: boolean } = {}) =>
  eventKeys({ key, shiftKey: false, metaKey: false, ctrlKey: false, ...mods });

describe('shortcuts', () => {
  it('gives each key one meaning, apart from finishing, deleting and cancelling', () => {
    const keys = SHORTCUTS.flatMap(({ items }) => items.map((s) => s.keys)).filter(
      (k) => !EDITOR_KEYS.includes(k) && k !== 'Shift+click' && k !== 'Shift+Backspace',
    );
    expect(keys.filter((k, i) => keys.indexOf(k) !== i)).toEqual([]);
  });

  it('names pressed keys as the table does', () => {
    expect(press('t')).toBe('T');
    expect(press('T', { shiftKey: true })).toBe('Shift+T');
    expect(press('Z', { shiftKey: true, metaKey: true })).toBe('Shift+Mod+Z');
    expect(press('d', { ctrlKey: true })).toBe('Mod+D');
    expect(press('Backspace', { shiftKey: true })).toBe('Shift+Backspace');
    expect(press(' ')).toBe('Space');
  });

  it('ignores Shift where it is only needed to type the sign', () => {
    expect(press('?', { shiftKey: true })).toBe('?');
    expect(press('+', { shiftKey: true })).toBe('+');
    expect(press('=')).toBe('+');
    expect(press('5', { shiftKey: true })).toBe('5');
  });
});
