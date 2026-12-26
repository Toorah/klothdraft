// Share links: the pattern of a project, compressed into the part of the address after "#".
// Browsers never send that part to the server. A link holds the same document as a saved project file, without
// the reference, fabric photos and body measurements, and is read back through the same checks.
import type { GarmentProject } from '../types';
import { parseMeasurements, parseProjectJson, serializeProject } from './storage';
import { isBuiltInFabric } from '../fabric/presets';
import { allPoints } from '../pattern/innerLines';

const HASH_KEY = '#pattern=';
/** A short link can unpack to a huge document that would fill the storage of the open tabs. */
const MAX_UNPACKED_BYTES = 500_000;
/** Pieces of 100 square metres together. The fabric mesh of a much larger garment would freeze the app at every start. */
const MAX_AREA_CM2 = 1_000_000;
/** 10 km in cm. Pieces placed absurdly far apart crash the browser tab. */
const MAX_COORDINATE = 1_000_000;

/** What a link carries of a project. */
function sharedProject({ name, panels, groups, seams, fabrics, avatarGender, pressure, hideBody, texts }: GarmentProject): GarmentProject {
  return {
    name,
    panels,
    ...(groups && { groups }),
    seams,
    // Every device has the built-in fabrics.
    fabrics: fabrics.filter((f) => !isBuiltInFabric(f.id)).map((f) => ({ ...f, textureUrl: undefined })),
    selectedPanelId: null,
    avatarGender,
    pressure,
    hideBody,
    texts,
  };
}

/** Pipes bytes through a (de)compressor; throws when more than `limit` bytes come out. */
async function pump(bytes: Uint8Array<ArrayBuffer>, through: GenericTransformStream, limit = Infinity): Promise<Uint8Array<ArrayBuffer>> {
  const reader = (new Blob([bytes]).stream().pipeThrough(through) as ReadableStream<Uint8Array<ArrayBuffer>>).getReader();
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) {
      await reader.cancel();
      throw new Error('The link unpacks to too much data');
    }
    chunks.push(value);
  }
  return new Uint8Array(await new Blob(chunks).arrayBuffer());
}

/**
 * The document of a saved file, made shorter: pieces are rounded to 0.1 mm (other values, such as angles, to 0.0001)
 * and get short ids. Fabric settings can be tiny, so they stay exact.
 */
function compactJson(project: GarmentProject): string {
  const ids = new Map<unknown, string>();
  const things = [...project.panels, ...(project.groups ?? []), ...project.seams, ...project.panels.flatMap((panel) => panel.buttons ?? []), ...(project.texts ?? [])];
  for (const { id } of things) if (!ids.has(id)) ids.set(id, ids.size.toString(36));
  const idKeys = ['id', 'mirrorId', 'panelA', 'panelB', 'hole', 'group', 'parent'];

  function shorten(this: object, key: string, value: unknown): unknown {
    if (idKeys.includes(key)) return ids.get(value) ?? value;
    if (typeof value !== 'number') return value;
    // Only the place on the body has a z, and it is in metres.
    const steps = (key === 'x' || key === 'y') && !('z' in this) ? 100 : 10_000;
    return Math.round(value * steps) / steps;
  }
  const { panels, groups, seams, texts } = project;
  const short = JSON.parse(JSON.stringify({ panels, groups, seams, texts }, shorten)) as GarmentProject;
  return JSON.stringify(JSON.parse(serializeProject({ ...project, ...short })));
}

function isDrawable(project: GarmentProject): boolean {
  let inReach = true;
  JSON.stringify([project.panels, project.texts], (_key, value) => {
    if (typeof value === 'number' && Math.abs(value) > MAX_COORDINATE) inReach = false;
    return value;
  });
  return inReach && boxedArea(project) <= MAX_AREA_CM2;
}

/** Area of the boxes around the pieces, curve handles included. */
function boxedArea(project: GarmentProject): number {
  let area = 0;
  for (const panel of project.panels) {
    let [left, right, bottom, top] = [Infinity, -Infinity, Infinity, -Infinity];
    for (const { x, y, inHandle, outHandle } of allPoints(panel)) {
      for (const handle of [{ x: 0, y: 0 }, inHandle, outHandle]) {
        if (!handle) continue;
        left = Math.min(left, x + handle.x);
        right = Math.max(right, x + handle.x);
        bottom = Math.min(bottom, y + handle.y);
        top = Math.max(top, y + handle.y);
      }
    }
    if (right > left) area += (right - left) * (top - bottom);
  }
  return area;
}

export async function encodeShareHash(project: GarmentProject): Promise<string> {
  const bytes = new TextEncoder().encode(compactJson(sharedProject(project)));
  const packed = await pump(bytes, new CompressionStream('deflate-raw'));
  let binary = '';
  for (const byte of packed) binary += String.fromCharCode(byte);
  return HASH_KEY + btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

export function isShareHash(hash: string): boolean {
  return hash.startsWith(HASH_KEY);
}

/** Returns `null` for a link that is damaged, cut short, too large or not a pattern. */
export async function decodeShareHash(hash: string): Promise<GarmentProject | null> {
  if (!isShareHash(hash)) return null;
  try {
    const binary = atob(hash.slice(HASH_KEY.length).replaceAll('-', '+').replaceAll('_', '/'));
    const bytes = Uint8Array.from(binary, (char) => char.charCodeAt(0));
    const json = await pump(bytes, new DecompressionStream('deflate-raw'), MAX_UNPACKED_BYTES);
    const project = parseProjectJson(new TextDecoder().decode(json));
    return project && isDrawable(project) ? sharedProject(project) : null;
  } catch {
    return null;
  }
}

/** What a linked tablet sends to the computer: the same as a share link, plus the body measurements. */
export async function encodeForDevice(project: GarmentProject): Promise<string> {
  return JSON.stringify({ pattern: await encodeShareHash(project), measurements: project.measurements });
}

export async function decodeFromDevice(text: string): Promise<GarmentProject | null> {
  try {
    const { pattern, measurements } = JSON.parse(text) as { pattern: string; measurements: unknown };
    const project = await decodeShareHash(pattern);
    if (project) project.measurements = parseMeasurements(measurements) ?? undefined;
    return project;
  } catch {
    return null;
  }
}
