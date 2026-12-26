import { describe, expect, it, vi } from 'vitest';
import { parseProjectJson, serializeProject } from '../src/project/storage';
import { decodeShareHash, encodeShareHash } from '../src/project/shareLink';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { wrapText } from '../src/ui/textBoxes';
import type { GarmentProject, TextBox } from '../src/types';

vi.mock('../src/ui/theme', () => ({})); // it needs a page

const wrap = (text: string, width: number) => wrapText(text, width, (t) => t.length);

const project = (texts: unknown): GarmentProject => ({
  name: 'Notes',
  panels: [],
  seams: [],
  fabrics: DEFAULT_FABRICS,
  selectedPanelId: null,
  texts: texts as TextBox[],
});
const note = { id: 'text-1', text: 'Fold here\nthen sew', x: 12.3456, y: -4, size: 1.75 };

describe('text boxes', () => {
  it('break at spaces, at line breaks and inside words that are too long', () => {
    expect(wrap('sew the side', 8)).toEqual(['sew the', 'side']);
    expect(wrap('one\n\ntwo', 8)).toEqual(['one', '', 'two']);
    expect(wrap('a buttonholes', 6)).toEqual(['a', 'button', 'holes']);
    expect(wrap('', 6)).toEqual(['']);
  });

  it('are saved, and left out when they cannot be read', () => {
    expect(parseProjectJson(serializeProject(project([note])))!.texts).toEqual([note]);
    const broken = [{ ...note, x: 'far' }, { ...note, text: 3 }, { ...note, text: ' ' }, { ...note, size: 0 }, { ...note, size: 1e9 }, null];
    expect(parseProjectJson(serializeProject(project([...broken, note])))!.texts).toEqual([note]);
    expect(parseProjectJson(serializeProject(project('text')))!.texts).toBeUndefined();
  });

  it('go along in share links, unless they are absurdly far away', async () => {
    const opened = await decodeShareHash(await encodeShareHash(project([note, { ...note, id: 'text-2', text: 'Second' }])));
    expect(opened!.texts).toEqual([
      { ...note, id: '0', x: 12.35 },
      { ...note, id: '1', x: 12.35, text: 'Second' },
    ]);
    expect(await decodeShareHash(await encodeShareHash(project([{ ...note, x: 1e9 }])))).toBeNull();
  });
});
