import { expect, test } from 'vitest';
import { f32ToF16 } from '../src/sim/bodySdf';

test('rounding up to the next power of two carries into the exponent', () => {
  expect(f32ToF16(0.99999)).toBe(f32ToF16(1));
  expect(f32ToF16(0.499999)).toBe(f32ToF16(0.5));
  expect(f32ToF16(-1.99999)).toBe(f32ToF16(-2));
});
