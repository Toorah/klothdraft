// Shakes the garment for a moment, so that cloth caught on the body comes loose and settles.
import type { Triple } from '../pattern/placement';

/** Counted in simulation steps, not seconds, so the garment moves the same on a slow device. */
export const WIGGLE_STEPS = 192;

/** How often the push goes around the body, and how strong it gets (m/s²). */
const WIGGLES = {
  /** Loose cloth swings about 3 cm to each side. */
  strong: { turns: 4, push: 10 },
  /** Loose cloth swings about 5 mm to each side. */
  fast: { turns: 12, push: 15 },
};
export type WiggleKind = keyof typeof WIGGLES;

/** The sideways push on the cloth at a step of the wiggle. It goes around the body and starts and ends gently. */
export function wigglePush(kind: WiggleKind, step: number): Triple {
  const { turns, push } = WIGGLES[kind];
  const now = push * Math.sin((Math.PI * step) / WIGGLE_STEPS);
  const angle = (2 * Math.PI * turns * step) / WIGGLE_STEPS;
  return [now * Math.cos(angle), 0, now * Math.sin(angle)];
}
