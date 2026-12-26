import { describe, expect, it } from 'vitest';
import { StepPacer } from '../src/sim/stepPacer';

/** Steps per frame once a screen and a GPU with these times have settled. */
function settle(refreshMs: number, stepMs: number, drawMs = 1, pacer = new StepPacer()): number {
  for (let i = 0; i < 100; i++) pacer.idleFrame(refreshMs);
  let free = 0; // when the GPU has done everything so far
  for (let i = 0; i < 100; i++) {
    const start = 1000 + i * refreshMs;
    const { steps } = pacer;
    free = Math.max(start, free) + drawMs + steps * stepMs;
    pacer.frameDone(steps, start, free);
  }
  return pacer.steps;
}

describe('steps per frame', () => {
  it('uses the time that is left in a refresh', () => {
    expect(settle(1000 / 60, 2)).toBe(5);
    expect(settle(1000 / 120, 1)).toBe(4);
  });

  it('keeps to one step when a device has no time to spare', () => {
    expect(settle(1000 / 60, 9)).toBe(1);
    expect(settle(1000 / 120, 30)).toBe(1);
  });

  it('goes back at once when steps get slower, and up again one by one', () => {
    const pacer = new StepPacer();
    expect(settle(1000 / 60, 1, 1, pacer)).toBe(10);
    pacer.frameDone(10, 5000, 5060);
    expect(pacer.steps).toBe(1);
    pacer.frameDone(1, 6000, 6002);
    expect(pacer.steps).toBe(2);
  });

  it('starts at one step again for other cloth, on the same screen', () => {
    const pacer = new StepPacer();
    expect(settle(1000 / 120, 1, 1, pacer)).toBe(4);
    const next = pacer.restarted();
    pacer.frameDone(4, 9000, 9001); // still in progress when the cloth changed
    expect(next.steps).toBe(1);
    next.frameDone(1, 9000, 9007);
    expect(next.steps).toBe(1);
  });

  it('does not take slow frames for a slow screen', () => {
    const pacer = new StepPacer();
    for (let i = 0; i < 100; i++) pacer.idleFrame(200);
    expect(settle(1000 / 60, 2, 1, pacer)).toBe(5);
  });
});
