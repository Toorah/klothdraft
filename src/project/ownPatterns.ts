// The patterns a user saved into the library, kept in this browser only.
import { openStore } from './indexedStore';

export interface OwnPattern {
  /** Also the key: saving under a name that is taken replaces that pattern. */
  name: string;
  /** The same text as a saved project file. */
  project: string;
  /** Data URL of the garment in 3D; only if it was simulated when the pattern was saved. */
  picture?: string;
}

const run = openStore('atelier3d-patterns', 'patterns');

export function listOwnPatterns(): Promise<OwnPattern[]> {
  return run<OwnPattern[]>('readonly', (store) => store.getAll());
}

export async function putOwnPattern(pattern: OwnPattern): Promise<void> {
  await run('readwrite', (store) => store.put(pattern, pattern.name));
}

export async function deleteOwnPattern(name: string): Promise<void> {
  await run('readwrite', (store) => store.delete(name));
}
