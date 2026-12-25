import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { fastenings } from '../src/pattern/closures';
import { sewnLength } from '../src/pattern/marks';
import { PRESETS } from '../src/pattern/presets';

describe('presets of the library', () => {
  it('have their own id, pieces to show and a 3D picture', () => {
    expect(new Set(PRESETS.map((preset) => preset.id)).size).toBe(PRESETS.length);
    for (const { id, create } of PRESETS) {
      expect(create().panels.length, id).toBeGreaterThan(0);
      expect(existsSync(`public/presets/${id}.webp`), `run scripts/preset_pictures.mjs --only=${id}`).toBe(true);
    }
  });
  it('have seams whose two edges are equally long', () => {
    for (const { id, create } of PRESETS) {
      const { panels, seams } = create();
      const length = (panel: string, edge: number) => sewnLength(panels.find((p) => p.id === panel)!.points, edge);
      for (const seam of seams) {
        const difference = length(seam.panelA, seam.edgeA) - length(seam.panelB, seam.edgeB);
        expect(Math.abs(difference), `${id} ${seam.id}`).toBeLessThan(0.3);
      }
    }
  });

  it('have a buttonhole for every button', () => {
    const { panels } = PRESETS.find((preset) => preset.id === 'shirt')!.create();
    expect(fastenings(panels)).toHaveLength(panels.flatMap((p) => p.buttons ?? []).filter((b) => b.kind === 'button').length);
  });
});
