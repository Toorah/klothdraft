import { describe, expect, it } from 'vitest';
import { DEFAULT_FABRICS } from '../src/fabric/presets';
import { clothLook, hasSheer, WEAVES } from '../src/fabric/surface';
import { PRESETS } from '../src/pattern/presets';
import { buildGarmentMesh } from '../src/pattern/triangulate';
import { parseFabric } from '../src/project/storage';

const fabric = (id: string) => DEFAULT_FABRICS.find((f) => f.id === id)!;
/** As unpack_surface in render.wgsl reads it. */
const unpack = (packed: number) => ({
  weave: WEAVES[packed & 7],
  sheen: ((packed >> 3) & 127) / 127,
  roughness: ((packed >> 10) & 127) / 127,
  threads: (packed >> 17) & 63,
});

describe('look of a fabric in 3D', () => {
  it('reaches the shader through a 32-bit float', () => {
    for (const f of DEFAULT_FABRICS) {
      const [r, g, b, packed] = new Float32Array(clothLook(f));
      [r, g, b].forEach((channel, i) => expect(channel).toBeCloseTo(f.color[i]!, 5));
      const surface = unpack(packed!);
      expect(surface.weave).toBe(f.weave);
      expect(surface.threads).toBe(f.weaveScale);
      expect(surface.sheen).toBeCloseTo(f.sheen, 1);
      expect(surface.roughness).toBeCloseTo(f.roughness, 1);
    }
  });

  it('gets glossier with the Shine slider, which leaves the roughness as it was', () => {
    const denim = fabric('raw-indigo-denim');
    expect(unpack(clothLook({ ...denim, sheen: 1 })[3]).roughness).toBeLessThan(0.3);
  });

  it('knows see-through fabrics', () => {
    expect(hasSheer(new Float32Array(clothLook(fabric('silk-organza'))))).toBe(true);
    expect(hasSheer(new Float32Array(clothLook(fabric('silk-charmeuse'))))).toBe(false);
  });

  it('is kept in copies made before there were weaves', () => {
    const { weave, ...old } = { ...fabric('belgian-linen'), id: 'copy' };
    expect(parseFabric(old)?.weave).toBe(weave);
    expect(parseFabric({ ...old, weaveScale: 99 })?.weave).toBe('plain');
    expect(parseFabric({ ...old, weave: 'knit' })?.weave).toBe('knit');
  });
});

describe('strips along the edges', () => {
  it('show the thickness at open edges and cover the gap at sewn ones', () => {
    const { panels, seams } = PRESETS.find((p) => p.id === 'dress')!.create();
    const { edgeStrips, seamLines, panelIds } = buildGarmentMesh(panels, seams, DEFAULT_FABRICS, 3);
    const key = (values: Uint32Array, i: number) => [values[i]!, values[i + 1]!].sort((a, b) => a - b).join();
    const sewn = new Set<string>();
    for (let i = 0; i < seamLines.length; i += 3) {
      if (panelIds[seamLines[i]!] === panelIds[seamLines[i + 1]!]) sewn.add(key(seamLines, i));
    }
    const widths = new Float32Array(edgeStrips.buffer);
    const covers = [];
    for (let i = 0; i < edgeStrips.length; i += 3) {
      if (widths[i + 2]! < 0) covers.push(key(edgeStrips, i));
      else expect(sewn.has(key(edgeStrips, i))).toBe(false);
    }
    expect(new Set(covers)).toEqual(sewn);
  });
});
