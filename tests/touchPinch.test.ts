import { describe, expect, it } from 'vitest';

import { TouchPinch } from '../src/ui/touchPinch';

const ev = (pointerId: number, clientX = 0, clientY = 0, pointerType = 'touch') => ({
  pointerId,
  pointerType,
  clientX,
  clientY,
});

describe('TouchPinch', () => {
  it('starts one-finger actions normally and turns into a pinch on the second finger', () => {
    const p = new TouchPinch();
    expect(p.down(ev(1, 0, 0), null)).toBe('start');
    expect(p.move(ev(1, 0, 0))).toBeNull();
    expect(p.down(ev(2, 100, 0), 1)).toBe('pinch');
    expect(p.move(ev(2, 200, 20))).toEqual({
      from: { clientX: 50, clientY: 0 },
      to: { clientX: 100, clientY: 10 },
      scale: Math.hypot(200, 20) / 100,
    });
  });

  it('stays navigation-only until every finger lifts', () => {
    const p = new TouchPinch();
    p.down(ev(1), null);
    p.down(ev(2, 100), 1);
    expect(p.up(ev(1))).toBe(true);
    expect(p.move(ev(2, 50))).toBeNull();
    expect(p.active).toBe(true);
    expect(p.down(ev(3), null)).toBe('pinch');
    p.up(ev(2));
    p.up(ev(3));
    expect(p.active).toBe(false);
    expect(p.down(ev(4), null)).toBe('start');
  });

  it('ignores touches while a pen or mouse is dragging', () => {
    const p = new TouchPinch();
    expect(p.down(ev(1, 0, 0, 'pen'), null)).toBe('start');
    expect(p.down(ev(2), 1)).toBe('ignore');
    expect(p.down(ev(3), 1)).toBe('ignore');
    expect(p.move(ev(2, 50))).toBeNull();
    expect(p.active).toBe(false);
  });

  it('lets the pen take over from a resting touch', () => {
    const p = new TouchPinch();
    p.down(ev(1), null);
    expect(p.down(ev(2, 0, 0, 'pen'), 1)).toBe('start');
    expect(p.up(ev(1))).toBe(false);
  });
});
