// Shakes the garment for a moment, so that cloth caught on the body comes loose and settles.
import type { Triple } from '../pattern/placement';

/** Counted in simulation steps, not seconds, so the garment moves the same on a slow device. */
const STEPS_PER_TURN = 48;
export const WIGGLE_STEPS = 4 * STEPS_PER_TURN;
/** Strongest push (m/s²). Loose cloth swings about 3 cm to each side. */
const PUSH = 10;

/** The sideways push on the cloth at a step of the wiggle. It goes around the body and starts and ends gently. */
export function wigglePush(step: number): Triple {
  const push = PUSH * Math.sin((Math.PI * step) / WIGGLE_STEPS);
  const angle = (2 * Math.PI * step) / STEPS_PER_TURN;
  return [push * Math.cos(angle), 0, push * Math.sin(angle)];
}
