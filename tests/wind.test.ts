import { expect, it } from 'vitest';
import { GUST_SPEED, GUST_TURN, WINDS, windAt, windSide } from '../src/sim/wind';

it('gusts stay within 80 to 120% and 15 degrees either way, use most of that range and change gradually', () => {
  const winds = Array.from({ length: 20000 }, (_, step) => windAt('medium', 90, step));
  const speeds = winds.map(([x, , z]) => Math.hypot(x, z) / WINDS.medium);
  const turns = winds.map(([x, , z]) => (Math.atan2(-x, -z) * 180) / Math.PI - 90);
  expect(Math.max(...speeds)).toBeLessThanOrEqual(1 + GUST_SPEED + 1e-9);
  expect(Math.min(...speeds)).toBeGreaterThanOrEqual(1 - GUST_SPEED - 1e-9);
  expect(Math.max(...speeds) - Math.min(...speeds)).toBeGreaterThan(1.8 * GUST_SPEED);
  expect(Math.max(...turns.map(Math.abs))).toBeLessThanOrEqual(GUST_TURN + 1e-9);
  expect(Math.max(...turns) - Math.min(...turns)).toBeGreaterThan(1.8 * GUST_TURN);
  for (let i = 1; i < winds.length; i++) {
    expect(Math.abs(speeds[i]! - speeds[i - 1]!)).toBeLessThan(0.01);
    expect(Math.abs(turns[i]! - turns[i - 1]!)).toBeLessThan(0.5);
  }
});

it('blows away from the side it comes from', () => {
  expect(windAt('strong', 0, 0)[2]).toBeLessThan(-3); // the front of the mannequin is at +z
  expect(windAt('strong', 90, 0)[0]).toBeLessThan(-3); // its left at +x
  expect([0, 90, 180, 270, 355].map(windSide)).toEqual(['front', 'left', 'back', 'right', 'front']);
});
