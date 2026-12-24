import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PRESETS } from '../src/pattern/presets';

describe('presets of the library', () => {
  it('have their own id, pieces to show and a 3D picture', () => {
    expect(new Set(PRESETS.map((preset) => preset.id)).size).toBe(PRESETS.length);
    for (const { id, create } of PRESETS) {
      expect(create().panels.length, id).toBeGreaterThan(0);
      expect(existsSync(`public/presets/${id}.webp`), `run scripts/preset_pictures.mjs --only=${id}`).toBe(true);
    }
  });
});
