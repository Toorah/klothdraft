// Links two devices on the same network, directly from browser to browser: the computer shows a code, the tablet answers
// with another one. A code holds what WebRTC needs to know about the other side.

/** One side of the connection. */
export interface Endpoint {
  ufrag: string;
  pwd: string;
  /** SHA-256 of the certificate: only the device that made the code can take part. */
  fingerprint: Uint8Array;
  /** Where the device can be reached. Browsers without camera permission give a random ".local" name. */
  hosts: { address: string; port: number }[];
}

const LINK_KEY = '#link=';
/** Easy to read and type: no I, L, O or U. */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const LOCAL_IPV4 = /^(10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/;
const LOCAL_NAME = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.local$/;

const fromBinary = (binary: string) => Array.from(binary, (char) => char.charCodeAt(0));
const toBase64 = (bytes: Iterable<number>) => btoa(String.fromCharCode(...bytes));

export function readEndpoint(sdp: string): Endpoint {
  const field = (pattern: RegExp) => {
    const match = pattern.exec(sdp);
    if (!match) throw new Error(`No ${pattern.source} in the connection description`);
    return match[1]!;
  };
  const hosts = [...sdp.matchAll(/^a=candidate:\S+ 1 udp \d+ (\S+) (\d+) typ host/gim)]
    .map((match) => ({ address: match[1]!, port: Number(match[2]) }))
    .filter(({ address }) => LOCAL_IPV4.test(address) || LOCAL_NAME.test(address))
    .sort((a, b) => Number(LOCAL_NAME.test(a.address)) - Number(LOCAL_NAME.test(b.address)));
  return {
    ufrag: field(/^a=ice-ufrag:(\S+)/m),
    pwd: field(/^a=ice-pwd:(\S+)/m),
    fingerprint: Uint8Array.from(field(/^a=fingerprint:sha-256 (\S+)/im).split(':'), (hex) => parseInt(hex, 16)),
    hosts,
  };
}

export function writeSdp({ ufrag, pwd, fingerprint, hosts }: Endpoint, type: 'offer' | 'answer'): string {
  return [
    'v=0',
    'o=- 1 1 IN IP4 127.0.0.1',
    's=-',
    't=0 0',
    'a=group:BUNDLE 0',
    'm=application 9 UDP/DTLS/SCTP webrtc-datachannel',
    'c=IN IP4 0.0.0.0',
    ...hosts.map(({ address, port }, i) => `a=candidate:${i + 1} 1 udp ${2113937151 - i} ${address} ${port} typ host`),
    `a=ice-ufrag:${ufrag}`,
    `a=ice-pwd:${pwd}`,
    'a=ice-options:trickle',
    `a=fingerprint:sha-256 ${Array.from(fingerprint, (byte) => byte.toString(16).padStart(2, '0').toUpperCase()).join(':')}`,
    `a=setup:${type === 'offer' ? 'actpass' : 'active'}`,
    'a=mid:0',
    'a=sctp-port:5000',
    'a=max-message-size:262144',
    '',
  ].join('\r\n');
}

/** CRC-8, which notices every single mistyped character. */
function checksum(bytes: readonly number[]): number {
  let crc = 0;
  for (const byte of bytes) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = crc & 0x80 ? ((crc << 1) ^ 0x07) & 0xff : crc << 1;
  }
  return crc;
}

function pack({ ufrag, pwd, fingerprint, hosts }: Endpoint, maxHosts: number): number[] {
  // Browsers write both as base64 characters.
  const [user, password] = [fromBinary(atob(ufrag)), fromBinary(atob(pwd))];
  const kept = hosts.slice(0, maxHosts);
  const bytes = [
    (user.length << 5) | password.length,
    kept.filter(({ address }) => !LOCAL_NAME.test(address)).length,
    ...user,
    ...password,
    ...fingerprint,
  ];
  for (const { address, port } of kept) {
    if (LOCAL_NAME.test(address)) bytes.push(...address.replace(/-|\.local/g, '').match(/../g)!.map((hex) => parseInt(hex, 16)));
    else bytes.push(...address.split('.').map(Number));
    bytes.push(port >> 8, port & 0xff);
  }
  return [...bytes, checksum(bytes)];
}

function unpack(bytes: number[]): Endpoint | null {
  if (bytes.length < 36 || checksum(bytes) !== 0) return null;
  let at = 0;
  const take = (count: number) => bytes.slice(at, (at += count));
  const [lengths, ipv4Count] = take(2) as [number, number];
  const ufrag = toBase64(take(lengths >> 5));
  const pwd = toBase64(take(lengths & 31));
  const fingerprint = Uint8Array.from(take(32));
  const hosts: Endpoint['hosts'] = [];
  const end = bytes.length - 1;
  while (at < end) {
    const named = hosts.length >= ipv4Count;
    if (at + (named ? 18 : 6) > end) return null;
    const hex = named ? take(16).map((byte) => byte.toString(16).padStart(2, '0')).join('') : '';
    const address = named ? `${hex.replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')}.local` : take(4).join('.');
    const [high, low] = take(2) as [number, number];
    // A code must not make the app contact anything outside the network.
    if (!named && !LOCAL_IPV4.test(address)) return null;
    hosts.push({ address, port: high * 256 + low });
  }
  return fingerprint.length === 32 && hosts.length >= ipv4Count ? { ufrag, pwd, fingerprint, hosts } : null;
}

export function encodeEndpoint(endpoint: Endpoint): string {
  return toBase64(pack(endpoint, 4)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

/** Returns `null` for text that is damaged or not an endpoint. */
export function decodeEndpoint(text: string): Endpoint | null {
  try {
    return unpack(fromBinary(atob(text.replaceAll('-', '+').replaceAll('_', '/'))));
  } catch {
    return null;
  }
}

/**
 * The computer's code: an address that opens the app, so that the tablet's own camera app can read it too.
 * The secret is for the notes at the pairing server, see letterbox.ts; without a server there is none.
 */
export function writeLinkHash(offer: string, secret: string | null): string {
  return LINK_KEY + offer + (secret ? `.${secret}` : '');
}

export function isLinkHash(hash: string): boolean {
  return hash.startsWith(LINK_KEY);
}

export function readLinkHash(hash: string): { offer: string; secret: string | null } | null {
  const match = /^([\w-]+)(?:\.([0-9a-f]{32}))?$/.exec(isLinkHash(hash) ? hash.slice(LINK_KEY.length) : '');
  return match && decodeEndpoint(match[1]!) ? { offer: match[1]!, secret: match[2] ?? null } : null;
}

/** The tablet's code, kept short because it may be typed. One place to reach it is enough: the computer's code has more. */
export function writeAnswerCode(endpoint: Endpoint): string {
  let bits = pack(endpoint, 1).map((byte) => byte.toString(2).padStart(8, '0')).join('');
  bits = bits.padEnd(Math.ceil(bits.length / 5) * 5, '0');
  return bits.match(/.{5}/g)!.map((five) => ALPHABET[parseInt(five, 2)]).join('');
}

export function readAnswerCode(text: string): Endpoint | null {
  const code = text.toUpperCase().replace(/[\s-]/g, '').replaceAll('O', '0').replace(/[IL]/g, '1');
  let bits = '';
  for (const char of code) {
    const value = ALPHABET.indexOf(char);
    if (value < 0) return null;
    bits += value.toString(2).padStart(5, '0');
  }
  return unpack((bits.match(/.{8}/g) ?? []).map((byte) => parseInt(byte, 2)));
}

/** How long to look for ways to reach this device. On one network that takes well under a second. */
const GATHER_MS = 3000;
/** Sent before closing on purpose, so that the other device does not try to connect again. */
const GOODBYE = 'goodbye';

export class DeviceLink {
  // No STUN or TURN servers: the devices find each other on the network they share.
  private readonly pc = new RTCPeerConnection();
  private readonly channel = this.pc.createDataChannel('pattern', { negotiated: true, id: 0 });
  private wakeLock: WakeLockSentinel | null = null;
  private opened = false;
  private closed = false;

  constructor(private readonly on: { open(): void; message(text: string): void; lost(onPurpose: boolean): void }) {
    this.channel.onopen = () => {
      this.opened = true;
      void this.stayAwake();
      on.open();
    };
    this.channel.onmessage = ({ data }) => {
      if (data === GOODBYE) this.lose(true);
      else if (typeof data === 'string') on.message(data);
    };
    this.channel.onclose = () => this.lose();
    this.pc.onconnectionstatechange = () => {
      // Before it was open this only means that the computer does not have the tablet's code yet.
      if (this.pc.connectionState === 'failed' && this.opened) this.lose();
    };
    document.addEventListener('visibilitychange', this.stayAwake);
    window.addEventListener('pagehide', this.close);
  }

  get isOpen(): boolean {
    return this.opened && !this.closed;
  }

  /** On the computer: what its code has to say. */
  async offer(): Promise<Endpoint> {
    await this.pc.setLocalDescription();
    return this.ownEndpoint();
  }

  /** On the computer: connect to the tablet. */
  async accept(answer: Endpoint): Promise<void> {
    await this.pc.setRemoteDescription({ type: 'answer', sdp: writeSdp(answer, 'answer') });
  }

  /** On the tablet. */
  async answer(offer: Endpoint): Promise<Endpoint> {
    await this.pc.setRemoteDescription({ type: 'offer', sdp: writeSdp(offer, 'offer') });
    await this.pc.setLocalDescription();
    return this.ownEndpoint();
  }

  send(text: string): void {
    this.channel.send(text);
  }

  /** End the link on both devices. */
  unlink(): void {
    if (this.isOpen) this.channel.send(GOODBYE);
    this.closed = true;
    window.setTimeout(this.close, 300); // closing at once would drop the message
  }

  close = (): void => {
    this.closed = true;
    document.removeEventListener('visibilitychange', this.stayAwake);
    window.removeEventListener('pagehide', this.close);
    void this.wakeLock?.release();
    this.pc.close();
  };

  private lose(onPurpose = false): void {
    if (this.closed) return;
    this.close();
    this.on.lost(onPurpose);
  }

  private async ownEndpoint(): Promise<Endpoint> {
    if (this.pc.iceGatheringState !== 'complete') {
      await new Promise<void>((resolve) => {
        window.setTimeout(resolve, GATHER_MS);
        this.pc.addEventListener('icegatheringstatechange', () => {
          if (this.pc.iceGatheringState === 'complete') resolve();
        });
      });
    }
    return readEndpoint(this.pc.localDescription!.sdp);
  }

  /** A tablet that switches its screen off drops the link. */
  private stayAwake = async (): Promise<void> => {
    if (!this.isOpen || document.hidden) return;
    try {
      const lock = await navigator.wakeLock?.request('screen');
      if (this.closed) void lock?.release();
      else this.wakeLock = lock ?? null;
    } catch {
      // For example a low battery: the link works without it.
    }
  };
}
