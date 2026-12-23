import { expect, it } from 'vitest';
import manifest from '../public/manifest.json';

it('uses the same name on home screens as in the app', () => {
  expect(manifest.name).toBe(import.meta.env.VITE_APP_NAME);
});
