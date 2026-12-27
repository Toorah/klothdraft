// Changed from upstream Atelier 3D: lengths besides the four sizes, readable limits, unused procedural body removed.
// Sizes and limits of the two mannequins. bodyShape.ts gives the body these sizes.
import type { AvatarMeasurements, BodyFigure } from '../types';

export type AvatarGender = 'female' | 'male';
export type MeasurementKey = Exclude<keyof AvatarMeasurements, 'figure'>;
export type FullMeasurements = Record<MeasurementKey, number>;
export const FIGURE_KEYS = ['upperBack', 'lowerBack', 'shoulders', 'tummy', 'seat', 'bustHeight', 'bustFullness'] as const satisfies ReadonlyArray<keyof BodyFigure>;

/** Sizes of the standard bodies. The lengths and the last six girths are those that the bodies have at their standard height. */
const STANDARD: Record<AvatarGender, FullMeasurements> = {
  female: { bustCm: 88, waistCm: 68, hipCm: 96, heightCm: 168, shoulderCm: 35.5, backCm: 32.5, armCm: 49.8, legCm: 76.3, neckCm: 29.3, upperArmCm: 25.2, thighCm: 52.5, underbustCm: 72.4, wristCm: 12.3, calfCm: 33.5 },
  male: { bustCm: 100, waistCm: 84, hipCm: 98, heightCm: 178, shoulderCm: 42.6, backCm: 40.8, armCm: 55.9, legCm: 85, neckCm: 36.6, upperArmCm: 29.8, thighCm: 57.2, underbustCm: 91.7, wristCm: 15, calfCm: 36.3 },
};

/** The others are left out, so they go with these four. */
export function getDefaultMeasurements(gender: AvatarGender): AvatarMeasurements {
  const { bustCm, waistCm, hipCm, heightCm } = STANDARD[gender];
  return { bustCm, waistCm, hipCm, heightCm };
}

/** How far each measurement can move from the standard body, as a factor. */
const SCALE_LIMITS: Record<MeasurementKey, [number, number]> = {
  bustCm: [0.78, 1.32],
  waistCm: [0.74, 1.38],
  hipCm: [0.78, 1.32],
  heightCm: [0.85, 1.18],
  shoulderCm: [0.85, 1.25],
  backCm: [0.85, 1.35],
  armCm: [0.8, 1.4],
  legCm: [0.85, 1.2],
  neckCm: [0.9, 1.4],
  upperArmCm: [0.8, 1.6],
  thighCm: [0.78, 1.32],
  underbustCm: [0.78, 1.32],
  wristCm: [0.8, 1.6],
  calfCm: [0.78, 1.4],
};

/** Smallest and largest whole centimetres the avatar can actually show. */
export function measurementLimits(gender: AvatarGender, key: MeasurementKey): { min: number; max: number } {
  const standard = STANDARD[gender][key];
  const [lo, hi] = SCALE_LIMITS[key];
  return { min: Math.ceil(standard * lo), max: Math.floor(standard * hi) };
}
