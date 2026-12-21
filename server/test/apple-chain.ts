import { INTERMEDIATE_MARKER, LEAF_MARKER, sha256Hex } from '../src/x509';

const DAY = 86_400_000;

type Curve = 'P-256' | 'P-384';

interface Party {
  keys: CryptoKeyPair;
  curve: Curve;
  name: string;
}

export interface Chain {
  rootSha256: string;
  x5c: string[];
  leaf: CryptoKeyPair;
}

export interface ChainOptions {
  leafValidity?: [number, number];
  leafMarker?: boolean;
  intermediateMarker?: boolean;
  intermediateAuthority?: boolean;
  leafExtensions?: number;
  intermediateSigner?: 'root' | 'stranger';
  leafCurve?: Curve;
}

function concat(parts: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0));
  parts.reduce((offset, part) => {
    out.set(part, offset);
    return offset + part.length;
  }, 0);
  return out;
}

function lengthOf(length: number): Uint8Array {
  if (length < 0x80) {
    return Uint8Array.of(length);
  }
  const count = Math.ceil(Math.log2(length + 1) / 8);
  const bytes = Array.from({ length: count }, (_, index) => (length >> (8 * (count - 1 - index))) & 0xff);
  return Uint8Array.of(0x80 | bytes.length, ...bytes);
}

export function tlv(tag: number, ...parts: Uint8Array[]): Uint8Array {
  const value = concat(parts);
  return concat([Uint8Array.of(tag), lengthOf(value.length), value]);
}

export const sequence = (...parts: Uint8Array[]): Uint8Array => tlv(0x30, ...parts);

function oid(dotted: string): Uint8Array {
  const [a, b, ...rest] = dotted.split('.').map(Number);
  const arcs = [a * 40 + b, ...rest].flatMap((arc) => {
    const count = Math.max(1, Math.ceil(Math.log2(arc + 1) / 7));
    const groups = Array.from({ length: count }, (_, index) => (arc >> (7 * (count - 1 - index))) & 0x7f);
    return groups.map((group, index) => (index < groups.length - 1 ? group | 0x80 : group));
  });
  return tlv(0x06, Uint8Array.from(arcs));
}

function integer(bytes: Uint8Array): Uint8Array {
  const start = bytes.findIndex((byte) => byte !== 0);
  const digits = start === -1 ? Uint8Array.of(0) : bytes.subarray(start);
  return tlv(0x02, digits[0] & 0x80 ? concat([Uint8Array.of(0), digits]) : digits);
}

function utcTime(ms: number): Uint8Array {
  const iso = new Date(ms).toISOString();
  const text = iso.slice(2, 4) + iso.slice(5, 7) + iso.slice(8, 10) + iso.slice(11, 13) + iso.slice(14, 16) + iso.slice(17, 19) + 'Z';
  return tlv(0x17, new TextEncoder().encode(text));
}

function name(common: string): Uint8Array {
  return sequence(tlv(0x31, sequence(oid('2.5.4.3'), tlv(0x0c, new TextEncoder().encode(common)))));
}

function extension(id: string, value: Uint8Array): Uint8Array {
  return sequence(oid(id), tlv(0x04, value));
}

const HASHES: Readonly<Record<Curve, { hash: string; oid: string }>> = {
  'P-256': { hash: 'SHA-256', oid: '1.2.840.10045.4.3.2' },
  'P-384': { hash: 'SHA-384', oid: '1.2.840.10045.4.3.3' },
};

async function party(curve: Curve, common: string): Promise<Party> {
  const keys = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: curve }, true, ['sign', 'verify'])) as CryptoKeyPair;
  return { keys, curve, name: common };
}

export function derSignature(raw: Uint8Array): Uint8Array {
  const half = raw.length / 2;
  return sequence(integer(raw.subarray(0, half)), integer(raw.subarray(half)));
}

async function certificate(subject: Party, issuer: Party, validity: [number, number], extensions: Uint8Array[]): Promise<Uint8Array> {
  const algorithm = sequence(oid(HASHES[issuer.curve].oid));
  const spki = new Uint8Array((await crypto.subtle.exportKey('spki', subject.keys.publicKey)) as ArrayBuffer);
  const tbs = sequence(
    tlv(0xa0, integer(Uint8Array.of(2))),
    integer(crypto.getRandomValues(new Uint8Array(8))),
    algorithm,
    name(issuer.name),
    sequence(utcTime(validity[0]), utcTime(validity[1])),
    name(subject.name),
    spki,
    ...(extensions.length === 0 ? [] : [tlv(0xa3, sequence(...extensions))]),
  );
  const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: HASHES[issuer.curve].hash }, issuer.keys.privateKey, tbs));
  return sequence(tbs, algorithm, tlv(0x03, Uint8Array.of(0), derSignature(raw)));
}

function base64(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes));
}

export function base64url(bytes: Uint8Array): string {
  return base64(bytes).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

export async function makeChain(options: ChainOptions = {}): Promise<Chain> {
  const now = Date.now();
  const wide: [number, number] = [now - 3650 * DAY, now + 3650 * DAY];
  const root = await party('P-384', 'Test Root CA');
  const stranger = await party('P-384', 'Test Root CA');
  const intermediate = await party('P-384', 'Test Intermediate CA');
  const leaf = await party(options.leafCurve ?? 'P-256', 'Test Store Signing');
  const authority = extension('2.5.29.19', sequence(tlv(0x01, Uint8Array.of(0xff))));
  const marker = (id: string): Uint8Array => extension(id, tlv(0x05));
  const rootDer = await certificate(root, root, wide, [authority]);
  const intermediateDer = await certificate(intermediate, options.intermediateSigner === 'stranger' ? stranger : root, wide, [
    ...(options.intermediateAuthority === false ? [] : [authority]),
    ...(options.intermediateMarker === false ? [] : [marker(INTERMEDIATE_MARKER)]),
  ]);
  const extras = Array.from({ length: options.leafExtensions ?? 0 }, (_, index) => marker('1.3.6.1.4.1.55555.' + (index + 1)));
  const leafDer = await certificate(leaf, intermediate, options.leafValidity ?? wide, [
    ...(options.leafMarker === false ? [] : [marker(LEAF_MARKER)]),
    ...extras,
  ]);
  return { rootSha256: await sha256Hex(rootDer), x5c: [leafDer, intermediateDer, rootDer].map(base64), leaf: leaf.keys };
}

export async function signJws(chain: Chain, payload: unknown, header: Record<string, unknown> = {}): Promise<string> {
  const encode = (value: unknown): string => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const head = encode({ alg: 'ES256', x5c: chain.x5c, ...header });
  const body = encode(payload);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, chain.leaf.privateKey, new TextEncoder().encode(head + '.' + body));
  return head + '.' + body + '.' + base64url(new Uint8Array(signature));
}
