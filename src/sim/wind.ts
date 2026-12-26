// Wind that blows on the garment, with gusts, for as long as it is on.
import type { Triple } from '../pattern/placement';

/** Wind speeds in m/s. */
export const WINDS = { light: 1.5, medium: 3, strong: 5 };
export type WindStrength = keyof typeof WINDS;

/** How far gusts change the speed (as a part of it) and the direction (degrees), either way. */
export const GUST_SPEED = 0.2;
export const GUST_TURN = 15;
/** Steps from one random value to the next: about 0.6 s and 1.1 s of simulated time. */
const SPEED_STEPS = 80;
const TURN_STEPS = 150;

const SIDES = ['front', 'front left', 'left', 'back left', 'back', 'back right', 'right', 'front right'];
/** The side of the mannequin that the wind comes from. */
export const windSide = (degrees: number): string => SIDES[Math.round(degrees / 45) % 8]!;

/** A random value from -1 to 1 that always is the same for the same whole number. */
function randomAt(n: number): number {
  const x = Math.sin(n * 12.9898) * 43758.5453;
  return 2 * (x - Math.floor(x)) - 1;
}

/** Goes smoothly from one random value to the next. */
function noise(t: number, seed: number): number {
  const n = Math.floor(t);
  const f = t - n;
  const from = randomAt(n + seed);
  return from + (randomAt(n + 1 + seed) - from) * f * f * (3 - 2 * f);
}

/** Which way wind blows that comes from `degrees` around the vertical axis: 0 is the front of the mannequin, 90 its left side. */
export function windDirection(degrees: number): Triple {
  const angle = (degrees * Math.PI) / 180;
  return [-Math.sin(angle), 0, -Math.cos(angle)];
}

/**
 * The wind (m/s) at a simulation step; counting steps instead of seconds makes it the same on a slow device.
 */
export function windAt(strength: WindStrength, degrees: number, step: number): Triple {
  const speed = WINDS[strength] * (1 + GUST_SPEED * noise(step / SPEED_STEPS, 0));
  const [x, y, z] = windDirection(degrees + GUST_TURN * noise(step / TURN_STEPS, 5000));
  return [speed * x, y, speed * z];
}
