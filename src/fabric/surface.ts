// How a fabric looks in the 3D view: its weave, and what is packed for the shader (Surface in render.wgsl).
import type { FabricPreset } from '../types';

/** In the order of the WEAVE constants in render.wgsl. */
export const WEAVES = ['smooth', 'plain', 'slub', 'twill', 'satin', 'knit', 'crepe', 'sheer'] as const;
export type Weave = (typeof WEAVES)[number];

export function isWeave(value: unknown): value is Weave {
  return (WEAVES as readonly unknown[]).includes(value);
}

/** Added fabrics have a slider for shine but not for roughness, so a copy made shinier or duller than its original has to change along. */
function roughnessOf({ sheen, roughness }: FabricPreset): number {
  const usual = 0.9 - 0.7 * sheen;
  return Math.abs(roughness - usual) > 0.2 ? usual : roughness;
}

/** Whole numbers up to 2^23, which a 32-bit float holds exactly. */
function packSurface(fabric: FabricPreset): number {
  const step = (value: number, most: number) => Math.round(Math.min(1, Math.max(0, value)) * most);
  return (
    WEAVES.indexOf(fabric.weave) +
    step(fabric.sheen, 127) * 2 ** 3 +
    step(roughnessOf(fabric), 127) * 2 ** 10 +
    step(fabric.weaveScale / 63, 63) * 2 ** 17
  );
}

/** What the 3D view needs at each corner of the cloth: red, green, blue and the packed surface. */
export function clothLook(fabric: FabricPreset): [number, number, number, number] {
  return [...fabric.color, packSurface(fabric)];
}

/** Whether any corner of the cloth has a see-through fabric. */
export function hasSheer(look: Float32Array): boolean {
  const sheer = WEAVES.indexOf('sheer');
  return look.some((value, i) => i % 4 === 3 && value % 8 === sheer);
}

/** In metres. A hem is folded over, and real fabric would hardly show from a normal distance, so this is more than one layer. */
export function edgeThickness({ density }: FabricPreset): number {
  return Math.min(0.003, density * 0.007);
}
