// Changed from upstream Atelier 3D: lengths besides the four sizes, readable limits, unused procedural body removed.
// Sizes and limits of the two mannequins. bodyShape.ts gives the body these sizes.
import type { AvatarMeasurements } from '../types';

export type AvatarGender = 'female' | 'male';
export type MeasurementKey = keyof AvatarMeasurements;
export type FullMeasurements = Required<AvatarMeasurements>;

/** Sizes of the standard bodies. The lengths are those that the bodies have at their standard height. */
const STANDARD: Record<AvatarGender, FullMeasurements> = {
  female: { bustCm: 88, waistCm: 68, hipCm: 96, heightCm: 168, shoulderCm: 35.5, backCm: 32.5, armCm: 49.8, legCm: 76.3 },
  male: { bustCm: 100, waistCm: 84, hipCm: 98, heightCm: 178, shoulderCm: 42.6, backCm: 40.8, armCm: 55.9, legCm: 85 },
};

/** The lengths are left out, so they follow the height. */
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
};

/** Smallest and largest whole centimetres the avatar can actually show. */
export function measurementLimits(gender: AvatarGender, key: MeasurementKey): { min: number; max: number } {
  const standard = STANDARD[gender][key];
  const [lo, hi] = SCALE_LIMITS[key];
  return { min: Math.ceil(standard * lo), max: Math.floor(standard * hi) };
}
