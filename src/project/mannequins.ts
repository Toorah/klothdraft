// Mannequins the user saved under a name, such as one for each person they sew for. They are the sizes of real people, so
// they stay in this browser: no project, file or link holds the list or a name from it. A pattern gets a copy of the sizes.
import type { AvatarGender } from '../sim/avatar';
import type { AvatarMeasurements } from '../types';
import { getLocalStorage, parseMeasurements } from './storage';

export interface SavedMannequin {
  /** Saving under a name that is taken replaces that mannequin. */
  name: string;
  gender: AvatarGender;
  measurements: AvatarMeasurements;
}

export const MANNEQUINS_KEY = 'atelier3d.mannequins.v1';

function parseMannequin(value: unknown): SavedMannequin | null {
  const { name, gender, measurements } = (value ?? {}) as Record<string, unknown>;
  const sizes = parseMeasurements(measurements);
  if (typeof name !== 'string' || !name || !sizes) return null;
  return { name, gender: gender === 'male' ? 'male' : 'female', measurements: sizes };
}

export function listMannequins(): SavedMannequin[] {
  try {
    const stored: unknown = JSON.parse(getLocalStorage()?.getItem(MANNEQUINS_KEY) ?? '[]');
    return Array.isArray(stored) ? stored.map(parseMannequin).filter((m) => m !== null) : [];
  } catch {
    return []; // unreadable storage
  }
}

/** Returns false when the device refused to store them. */
function store(mannequins: SavedMannequin[]): boolean {
  try {
    const storage = getLocalStorage();
    if (!storage) return false;
    storage.setItem(MANNEQUINS_KEY, JSON.stringify(mannequins.sort((a, b) => a.name.localeCompare(b.name))));
    return true;
  } catch {
    return false;
  }
}

/** Reads the list again first, because another window may have changed it. Returns false when it could not be stored. */
export const putMannequin = (mannequin: SavedMannequin): boolean =>
  store([...listMannequins().filter((m) => m.name !== mannequin.name), mannequin]);

export const deleteMannequin = (name: string): boolean => store(listMannequins().filter((m) => m.name !== name));

export function sameMannequin(a: Omit<SavedMannequin, 'name'>, b: Omit<SavedMannequin, 'name'>): boolean {
  const sizes = (m: AvatarMeasurements) => JSON.stringify(parseMeasurements(m)); // in the same order
  return a.gender === b.gender && sizes(a.measurements) === sizes(b.measurements);
}
