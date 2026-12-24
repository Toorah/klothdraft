// Short encrypted notes between two devices that know the same secret, left at the pairing server (server/pairing.mjs).
// The secret travels in the QR code only, so the server can neither read nor forge a note.

/** Empty when the app was built without a pairing server. The content rule in index.html allows only this address. */
const SERVER: string = import.meta.env.VITE_PAIRING_URL ?? '';
export const hasPairingServer = SERVER !== '';

const IV_BYTES = 12;
/** A server on a free plan sleeps when unused, and needs up to a minute to answer again. */
const WAKE_MS = 90_000;
const RETRY_MS = 2000;
const POST_MS = 8000;
/** Shorter than the time after which such a server falls asleep. */
const AWAKE_MS = 5 * 60_000;

let awakeUntil = 0;
let waking: Promise<void> | null = null;

/** Resolves once the pairing server answers, and fails if it does not in time. */
export function wakeServer(): Promise<void> {
  if (Date.now() < awakeUntil) return Promise.resolve();
  waking ??= knock().finally(() => (waking = null));
  return waking;
}

async function knock(): Promise<void> {
  const signal = AbortSignal.timeout(WAKE_MS);
  while (!signal.aborted) {
    try {
      // While it wakes, the host may answer with a page of its own.
      const response = await fetch(SERVER, { ...REQUEST, signal });
      if ((await response.text()) === 'ok') {
        awakeUntil = Date.now() + AWAKE_MS;
        return;
      }
    } catch {
      // Not up yet, or no network.
    }
    await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
  }
  throw new Error('The pairing server does not answer');
}

const REQUEST: RequestInit = { credentials: 'omit', referrerPolicy: 'no-referrer', cache: 'no-store' };

export function newSecret(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const digest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
/** An address that only the two devices can work out. */
const boxFor = async (secret: string, label: string) =>
  Array.from((await digest(`box ${secret} ${label}`)).subarray(0, 16), (byte) => byte.toString(16).padStart(2, '0')).join('');
const keyFor = async (secret: string) => crypto.subtle.importKey('raw', await digest(`key ${secret}`), 'AES-GCM', false, ['encrypt', 'decrypt']);

async function post(box: string, body: string): Promise<string | null> {
  await wakeServer();
  try {
    const response = await fetch(SERVER + box, { ...REQUEST, method: 'POST', body, signal: AbortSignal.timeout(POST_MS) });
    if (response.status !== 204 && (body || response.status !== 200)) throw new Error(`The pairing server answered ${response.status}`);
    awakeUntil = Date.now() + AWAKE_MS;
    return response.status === 200 ? await response.text() : null;
  } catch (err) {
    awakeUntil = 0;
    throw err;
  }
}

export async function encryptNote(secret: string, text: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await keyFor(secret), new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...iv, ...new Uint8Array(sealed)));
}

/** Returns `null` for a note that was not written with this secret. */
export async function decryptNote(secret: string, note: string): Promise<string | null> {
  try {
    const bytes = Uint8Array.from(atob(note), (char) => char.charCodeAt(0));
    const iv = bytes.subarray(0, IV_BYTES);
    return new TextDecoder().decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, await keyFor(secret), bytes.subarray(IV_BYTES)));
  } catch {
    return null;
  }
}

export async function leaveNote(secret: string, label: string, text: string): Promise<void> {
  await post(await boxFor(secret, label), await encryptNote(secret, text));
}

export async function takeNote(secret: string, label: string): Promise<string | null> {
  const note = await post(await boxFor(secret, label), '');
  return note ? decryptNote(secret, note) : null;
}
