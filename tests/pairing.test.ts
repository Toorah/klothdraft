import { describe, expect, it } from 'vitest';
import { encode } from 'uqr';
import { readAnswerCode, readEndpoint, readLinkHash, writeAnswerCode, writeLinkHash, writeSdp } from '../src/project/pairing';

const NAME = 'ba2a9f32-897f-46c6-aedf-9349ecf11c4b.local';
const candidate = (address: string, more = 'udp 2113937151') => `a=candidate:1 1 ${more} ${address} 44063 typ host generation 0`;
const sdp = (...addresses: string[]) =>
  [
    'v=0',
    ...addresses.map((address) => candidate(address)),
    candidate('192.168.1.9', 'tcp 1518280447'),
    'a=ice-ufrag:he+h',
    'a=ice-pwd:CSGVAHxiOGeNHQR5/1llGCpy',
    `a=fingerprint:sha-256 ${Array.from({ length: 32 }, (_, i) => (i * 8).toString(16).padStart(2, '0').toUpperCase()).join(':')}`,
  ].join('\r\n');

describe('codes for linking devices', () => {
  it('survive the way through both codes and back into a description', () => {
    const endpoint = readEndpoint(sdp(NAME, '192.168.1.7', '10.0.0.3'));
    expect(endpoint.hosts.map((h) => h.address)).toEqual(['192.168.1.7', '10.0.0.3', NAME]);
    expect(readLinkHash(writeLinkHash(endpoint))).toEqual(endpoint);
    expect(readEndpoint(writeSdp(endpoint, 'offer'))).toEqual(endpoint);
    expect(readAnswerCode(writeAnswerCode(endpoint))).toEqual({ ...endpoint, hosts: [endpoint.hosts[0]] });
    const named = readEndpoint(sdp(NAME));
    expect(readAnswerCode(writeAnswerCode(named))).toEqual(named);
  });

  it('gives a tablet code of 100 characters that fits a small QR code', () => {
    const code = writeAnswerCode(readEndpoint(sdp('192.168.1.7')));
    expect(code).toHaveLength(100);
    expect(encode(code).version).toBeLessThanOrEqual(5);
  });

  it('accepts how people type and notices every single mistake', () => {
    const endpoint = readEndpoint(sdp('192.168.1.7'));
    const code = writeAnswerCode(endpoint);
    const typed = code.toLowerCase().replaceAll('0', 'o').replaceAll('1', 'l').replace(/.{4}/g, '$& ');
    expect(readAnswerCode(typed)).toEqual(endpoint);
    for (let i = 0; i < code.length - 1; i++) {
      expect(readAnswerCode(code.slice(0, i) + (code[i] === '7' ? '8' : '7') + code.slice(i + 1))).toBeNull();
    }
    expect(readAnswerCode(code.slice(0, -4))).toBeNull();
    expect(readAnswerCode('')).toBeNull();
    expect(readLinkHash('#link=%%')).toBeNull();
  });

  it('only leads to addresses inside the network', () => {
    expect(readEndpoint(sdp('8.8.8.8', '2a00::1', 'example.com')).hosts).toEqual([]);
    const outside = { ...readEndpoint(sdp()), hosts: [{ address: '8.8.8.8', port: 80 }] };
    expect(readLinkHash(writeLinkHash(outside))).toBeNull();
  });
});
