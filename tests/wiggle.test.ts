import { expect, it } from 'vitest';
import { steadyPush, WIGGLE_STEPS, wigglePush } from '../src/sim/wiggle';

it.each(['strong', 'fast'] as const)('%s: starts and ends gently and pushes to all sides alike', (kind) => {
  const pushes = Array.from({ length: WIGGLE_STEPS }, (_, step) => wigglePush(kind, step));
  expect(Math.hypot(...pushes[0]!)).toBeCloseTo(0);
  expect(Math.hypot(...pushes.at(-1)!)).toBeLessThan(0.3);
  const total = pushes.reduce((sum, p) => sum + Math.hypot(...p), 0);
  for (const axis of [0, 1, 2] as const) expect(Math.abs(pushes.reduce((sum, p) => sum + p[axis], 0))).toBeLessThan(0.05 * total);
});

it('keeps pushing with full strength while it stays on', () => {
  expect(Math.hypot(...steadyPush('strong', 0))).toBeCloseTo(0);
  expect(Math.hypot(...steadyPush('strong', 5000))).toBeCloseTo(Math.hypot(...wigglePush('strong', WIGGLE_STEPS / 2)));
});
