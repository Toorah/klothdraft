// The fabric library: the built-in fabrics plus the ones added on this device.
// One array is shared by every open project, so a change to a fabric shows wherever it is used.
import type { FabricPreset, GarmentProject } from '../types';
import { getLocalStorage, parseFabric } from '../project/storage';
import { DEFAULT_FABRICS, isBuiltInFabric } from './presets';

export const LIBRARY_KEY = 'atelier3d.fabrics.v1';
/** Fabric of new pieces, and of pieces whose own fabric was deleted. Always first in the library. */
export const FALLBACK_FABRIC_ID = 'cotton-poplin';

function cloneFabric(fabric: FabricPreset): FabricPreset {
  return { ...fabric, color: [...fabric.color] };
}

function builtInFabrics(): FabricPreset[] {
  const fabrics = DEFAULT_FABRICS.map(cloneFabric);
  const isFallback = (f: FabricPreset) => f.id === FALLBACK_FABRIC_ID;
  return [...fabrics.filter(isFallback), ...fabrics.filter((f) => !isFallback(f))];
}

export function loadLibrary(): FabricPreset[] {
  const library = builtInFabrics();
  try {
    const stored: unknown = JSON.parse(getLocalStorage()?.getItem(LIBRARY_KEY) ?? '[]');
    if (!Array.isArray(stored)) return library;
    for (const raw of stored) {
      const fabric = parseFabric(raw);
      if (fabric && !library.some((f) => f.id === fabric.id)) library.push(fabric);
    }
  } catch {
    // Unreadable storage: carry on with the fabrics read so far.
  }
  return library;
}

/** Returns false when the device refused to store the fabrics, for example because storage is full. */
export function saveLibrary(library: FabricPreset[]): boolean {
  try {
    const storage = getLocalStorage();
    if (!storage) return false;
    storage.setItem(LIBRARY_KEY, JSON.stringify(library.filter((f) => !isBuiltInFabric(f.id))));
    return true;
  } catch {
    return false;
  }
}

export function uniqueFabricName(library: FabricPreset[], wanted: string): string {
  const taken = new Set(library.map((f) => f.name));
  let name = wanted;
  for (let n = 2; taken.has(name); n++) name = `${wanted} ${n}`;
  return name;
}

/** Adds an editable copy of `source` to the library. */
export function addFabricCopy(library: FabricPreset[], source: FabricPreset, name: string): FabricPreset {
  const fabric = cloneFabric(source);
  fabric.id = `fabric-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  fabric.name = uniqueFabricName(library, name);
  fabric.description = '';
  library.push(fabric);
  return fabric;
}

function sameCloth(a: FabricPreset, b: FabricPreset): boolean {
  return (
    a.density === b.density &&
    a.triKe === b.triKe &&
    a.triKa === b.triKa &&
    a.edgeKe === b.edgeKe &&
    a.sheen === b.sheen &&
    a.textureUrl === b.textureUrl &&
    a.color.every((channel, i) => channel === b.color[i])
  );
}

/**
 * Point a loaded project at the shared library, adding the fabrics its pieces use that the library lacks.
 * Older projects could hold altered built-in fabrics; those become separate fabrics so the garment is unchanged.
 * A fabric that is already in the library keeps the library's version; its name is returned if the two differ.
 */
export function adoptProjectFabrics(project: GarmentProject, library: FabricPreset[]): string[] {
  const outdated: string[] = [];
  for (const fabric of project.fabrics) {
    const wearers = project.panels.filter((p) => p.fabricId === fabric.id);
    if (wearers.length === 0) continue;
    const known = library.find((f) => f.id === fabric.id);
    if (!known) {
      library.push(fabric);
    } else if (!sameCloth(known, fabric)) {
      if (isBuiltInFabric(fabric.id)) {
        const own =
          library.find((f) => !isBuiltInFabric(f.id) && sameCloth(f, fabric)) ??
          addFabricCopy(library, fabric, `${fabric.name}, changed`);
        for (const panel of wearers) panel.fabricId = own.id;
      } else {
        outdated.push(known.name);
      }
    }
  }
  project.fabrics = library;
  return outdated;
}

/**
 * Point a pattern sent by a linked tablet at the library. Its own fabrics follow the tablet in entries of their own,
 * so that a fabric of this device never changes. Returns whether any of them changed.
 */
export function followLinkedFabrics(project: GarmentProject, library: FabricPreset[]): boolean {
  let changed = false;
  for (const fabric of project.fabrics) {
    const wearers = project.panels.filter((p) => p.fabricId === fabric.id);
    if (isBuiltInFabric(fabric.id) || wearers.length === 0) continue;
    const linked = { ...fabric, id: `linked-${fabric.id}`, name: `${fabric.name}, from tablet` };
    for (const panel of wearers) panel.fabricId = linked.id;
    const known = library.find((f) => f.id === linked.id);
    if (!known) library.push(linked);
    else if (known.name !== linked.name || !sameCloth(known, linked)) Object.assign(known, linked);
    else continue;
    changed = true;
  }
  project.fabrics = library;
  return changed;
}
