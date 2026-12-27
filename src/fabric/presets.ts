// Changed from upstream Atelier 3D: isBuiltInFabric, weave of each fabric, more fabrics.
import type { FabricPreset } from '../types';

/**
 * The built-in fabrics. Their values are estimates: none were measured on real fabric.
 *
 * Densities are areal mass (kg/m²), bending values are NeDO edge
 * stiffness (`edgeKe`), and stretch values map to the triangle stretch
 * stiffness (`triKe`). Colours are stored as linear-ish sRGB triplets in 0..1.
 */
export const DEFAULT_FABRICS: FabricPreset[] = [
  {
    id: 'silk-charmeuse',
    name: 'Silk Charmeuse',
    category: 'sheer',
    description:
      'Liquid-drape mulberry silk with a mirrored face and matte reverse. Catches light like poured champagne.',
    density: 0.09,
    triKe: 4.0,
    triKa: 12.0,
    edgeKe: 0.00025,
    friction: 0.35,
    color: [0.93, 0.87, 0.73],
    sheen: 0.85,
    roughness: 0.28,
    weaveScale: 10,
    weave: 'satin',
  },
  {
    id: 'cotton-poplin',
    name: 'Cotton Poplin',
    category: 'woven',
    description:
      'Crisp, tightly woven shirting cotton with a dry hand and clean architectural folds.',
    density: 0.14,
    triKe: 7.5,
    triKa: 20.0,
    edgeKe: 0.0012,
    friction: 0.48,
    color: [0.39, 0.58, 0.93],
    sheen: 0.12,
    roughness: 0.72,
    weaveScale: 16,
    weave: 'plain',
  },
  {
    id: 'belgian-linen',
    name: 'Belgian Linen',
    category: 'woven',
    description:
      'Slubby long-staple flax with body and breathability. Softens with every wash while keeping its dry structure.',
    density: 0.21,
    triKe: 9.0,
    triKa: 24.0,
    edgeKe: 0.0018,
    friction: 0.56,
    color: [0.82, 0.76, 0.63],
    sheen: 0.18,
    roughness: 0.78,
    weaveScale: 18,
    weave: 'slub',
  },
  {
    id: 'raw-indigo-denim',
    name: 'Raw Indigo Denim',
    category: 'heavy',
    description:
      '14 oz rigid selvedge denim, rope-dyed indigo with a stiff, sculpting hand that fades with wear.',
    density: 0.38,
    triKe: 22.0,
    triKa: 45.0,
    edgeKe: 0.0045,
    friction: 0.72,
    color: [0.1, 0.14, 0.3],
    sheen: 0.04,
    roughness: 0.9,
    weaveScale: 22,
    weave: 'twill',
  },
  {
    id: 'cotton-jersey',
    name: 'Cotton Jersey',
    category: 'knit',
    description:
      'Fine-gauge single knit with four-way recovery and a fluid, second-skin drape.',
    density: 0.18,
    triKe: 5.5,
    triKa: 14.0,
    edgeKe: 0.0005,
    friction: 0.52,
    color: [0.55, 0.64, 0.51],
    sheen: 0.08,
    roughness: 0.82,
    weaveScale: 12,
    weave: 'knit',
  },
  {
    id: 'silk-organza',
    name: 'Silk Organza',
    category: 'sheer',
    description:
      'Featherweight sheer silk with a papery snap. Holds volume and translucency at once.',
    density: 0.05,
    triKe: 3.5,
    triKa: 9.5,
    edgeKe: 0.0022,
    friction: 0.3,
    color: [0.94, 0.71, 0.73],
    sheen: 0.65,
    roughness: 0.32,
    weaveScale: 24,
    weave: 'sheer',
  },
  {
    id: 'wool-crepe',
    name: 'Wool Crepe',
    category: 'heavy',
    description:
      'Dense worsted wool crepe with a pebbled surface and a fluid, weighty fall.',
    density: 0.28,
    triKe: 8.5,
    triKa: 26.0,
    edgeKe: 0.0014,
    friction: 0.6,
    color: [0.4, 0.09, 0.16],
    sheen: 0.06,
    roughness: 0.86,
    weaveScale: 20,
    weave: 'crepe',
  },
  {
    id: 'scuba-neoprene',
    name: 'Scuba Neoprene',
    category: 'heavy',
    description:
      'Bonded double-knit with memory and structure. Sculpts clean architectural shapes without a hem.',
    density: 0.34,
    triKe: 14.0,
    triKa: 32.0,
    edgeKe: 0.0055,
    friction: 0.78,
    color: [0.18, 0.2, 0.23],
    sheen: 0.03,
    roughness: 0.92,
    weaveScale: 8,
    weave: 'smooth',
  },
  // Added as a proposal: which fabrics belong here, and their values, are not decided. They stay within the range of those above.
  // A heavy fabric needs enough of triKe, or its weight stretches a skirt until it slides off the waist.
  {
    id: 'cotton-lawn',
    name: 'Cotton Lawn',
    category: 'woven',
    description:
      'Thin, smooth cotton for blouses, summer dresses and linings.',
    density: 0.075,
    triKe: 6.5,
    triKa: 18.0,
    edgeKe: 0.0007,
    friction: 0.45,
    color: [0.9, 0.8, 0.84],
    sheen: 0.15,
    roughness: 0.68,
    weaveScale: 30,
    weave: 'plain',
  },
  {
    id: 'calico',
    name: 'Calico',
    category: 'woven',
    description:
      'Plain unbleached cotton, used for test garments.',
    density: 0.15,
    triKe: 8.0,
    triKa: 21.0,
    edgeKe: 0.0014,
    friction: 0.5,
    color: [0.88, 0.83, 0.72],
    sheen: 0.05,
    roughness: 0.85,
    weaveScale: 14,
    weave: 'plain',
  },
  {
    id: 'viscose-challis',
    name: 'Viscose Challis',
    category: 'woven',
    description:
      'Soft, flowing viscose for dresses and wide trousers.',
    density: 0.13,
    triKe: 5.5,
    triKa: 15.0,
    edgeKe: 0.0004,
    friction: 0.42,
    color: [0.16, 0.38, 0.4],
    sheen: 0.2,
    roughness: 0.62,
    weaveScale: 17,
    weave: 'plain',
  },
  {
    id: 'taffeta',
    name: 'Taffeta',
    category: 'woven',
    description:
      'Tightly woven and shiny, stiff for its weight, so it stands away from the body.',
    density: 0.11,
    triKe: 8.0,
    triKa: 20.0,
    edgeKe: 0.0026,
    friction: 0.35,
    color: [0.42, 0.16, 0.42],
    sheen: 0.6,
    roughness: 0.35,
    weaveScale: 32,
    weave: 'plain',
  },
  {
    id: 'crepe-de-chine',
    name: 'Silk Crepe de Chine',
    category: 'sheer',
    description:
      'Light silk with a fine grain and a soft shine.',
    density: 0.07,
    triKe: 4.0,
    triKa: 12.0,
    edgeKe: 0.0003,
    friction: 0.38,
    color: [0.35, 0.47, 0.62],
    sheen: 0.45,
    roughness: 0.45,
    weaveScale: 26,
    weave: 'crepe',
  },
  {
    id: 'chiffon',
    name: 'Chiffon',
    category: 'sheer',
    description:
      'Very thin, soft and see-through, for scarves and layers over other fabric.',
    density: 0.05,
    triKe: 3.5,
    triKa: 9.5,
    edgeKe: 0.0003,
    friction: 0.35,
    color: [0.62, 0.74, 0.72],
    sheen: 0.15,
    roughness: 0.65,
    weaveScale: 28,
    weave: 'sheer',
  },
  {
    id: 'french-terry',
    name: 'French Terry',
    category: 'knit',
    description:
      'Sweatshirt fabric, with stitches outside and loops inside.',
    density: 0.28,
    triKe: 13.0,
    triKa: 32.0,
    edgeKe: 0.0011,
    friction: 0.58,
    color: [0.56, 0.57, 0.6],
    sheen: 0.04,
    roughness: 0.88,
    weaveScale: 9,
    weave: 'knit',
  },
  {
    id: 'ponte',
    name: 'Ponte Jersey',
    category: 'knit',
    description:
      'Firm double knit that keeps its shape, for skirts, fitted dresses and jackets.',
    density: 0.3,
    triKe: 14.0,
    triKa: 34.0,
    edgeKe: 0.0018,
    friction: 0.55,
    color: [0.2, 0.14, 0.26],
    sheen: 0.08,
    roughness: 0.8,
    weaveScale: 13,
    weave: 'knit',
  },
  {
    id: 'cotton-twill',
    name: 'Cotton Twill',
    category: 'heavy',
    description:
      'Sturdy cotton with diagonal ribs, for trousers, skirts and work jackets.',
    density: 0.25,
    triKe: 12.0,
    triKa: 28.0,
    edgeKe: 0.0024,
    friction: 0.6,
    color: [0.6, 0.49, 0.33],
    sheen: 0.08,
    roughness: 0.8,
    weaveScale: 19,
    weave: 'twill',
  },
  {
    id: 'cotton-canvas',
    name: 'Cotton Canvas',
    category: 'heavy',
    description:
      'Thick plain-woven cotton for bags, aprons and stiff jackets.',
    density: 0.34,
    triKe: 18.0,
    triKa: 38.0,
    edgeKe: 0.0048,
    friction: 0.65,
    color: [0.42, 0.45, 0.3],
    sheen: 0.03,
    roughness: 0.9,
    weaveScale: 11,
    weave: 'plain',
  },
  {
    id: 'wool-gabardine',
    name: 'Wool Gabardine',
    category: 'heavy',
    description:
      'Smooth, dense wool with fine diagonal ribs, for suits and coats.',
    density: 0.27,
    triKe: 10.0,
    triKa: 26.0,
    edgeKe: 0.0018,
    friction: 0.52,
    color: [0.27, 0.3, 0.36],
    sheen: 0.15,
    roughness: 0.7,
    weaveScale: 26,
    weave: 'twill',
  },
  {
    id: 'wool-melton',
    name: 'Wool Melton',
    category: 'heavy',
    description:
      'Thick felted wool for coats. The threads hardly show.',
    density: 0.48,
    triKe: 22.0,
    triKa: 45.0,
    edgeKe: 0.005,
    friction: 0.65,
    color: [0.5, 0.2, 0.12],
    sheen: 0.05,
    roughness: 0.92,
    weaveScale: 30,
    weave: 'crepe',
  },
];

export function isBuiltInFabric(id: string): boolean {
  return DEFAULT_FABRICS.some((fabric) => fabric.id === id);
}

function clamp01(value: number): number {
  if (!Number.isFinite(value)) return 0;
  return Math.min(1, Math.max(0, value));
}

/** Convert a 0..1 sRGB triplet to a lowercase `#rrggbb` string. */
export function rgbToHex(rgb: [number, number, number]): string {
  const toByte = (channel: number): string =>
    Math.round(clamp01(channel) * 255)
      .toString(16)
      .padStart(2, '0');

  return `#${toByte(rgb[0])}${toByte(rgb[1])}${toByte(rgb[2])}`;
}

/** Convert a `#rgb`, `#rrggbb`, or `#rrggbbaa` string to a 0..1 sRGB triplet. */
export function hexToRgb(hex: string): [number, number, number] {
  let normalized = hex.trim().replace(/^#/, '');

  if (normalized.length === 3) {
    normalized = normalized
      .split('')
      .map((character) => character + character)
      .join('');
  }

  if (normalized.length === 8) {
    normalized = normalized.slice(0, 6);
  }

  if (!/^[0-9a-fA-F]{6}$/.test(normalized)) {
    return [0, 0, 0];
  }

  const r = parseInt(normalized.slice(0, 2), 16) / 255;
  const g = parseInt(normalized.slice(2, 4), 16) / 255;
  const b = parseInt(normalized.slice(4, 6), 16) / 255;

  return [r, g, b];
}
