export const PROOF_REASONS = [
  'malformed',
  'wrong_algorithm',
  'wrong_chain',
  'wrong_root',
  'bad_chain',
  'expired',
  'not_apple',
  'bad_signature',
  'wrong_bundle',
  'unknown_product',
  'not_subscription',
  'wrong_environment',
  'wrong_transaction',
] as const;

export type ProofReason = (typeof PROOF_REASONS)[number];

export type Proof<T> = { ok: true; value: T } | { ok: false; reason: ProofReason };

export class ProofRefused extends Error {
  constructor(readonly reason: ProofReason) {
    super('Signed data refused: ' + reason);
  }
}

type Curve = 'P-256' | 'P-384';
type Hash = 'SHA-256' | 'SHA-384';

interface Der {
  tag: number;
  value: Uint8Array;
  whole: Uint8Array;
  depth: number;
}

export interface Certificate {
  der: Uint8Array;
  tbs: Uint8Array;
  hash: Hash;
  signature: Uint8Array;
  notBefore: number;
  notAfter: number;
  spki: Uint8Array;
  curve: Curve;
  extensions: ReadonlyMap<string, Uint8Array>;
}

const SEQUENCE = 0x30;
const OID = 0x06;
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const OCTET_STRING = 0x04;
const BOOLEAN = 0x01;
const UTC_TIME = 0x17;
const GENERALIZED_TIME = 0x18;
const EXTENSIONS = 0xa3;
const VERSION = 0xa0;

const EC_PUBLIC_KEY = '1.2.840.10045.2.1';
const CURVES: Readonly<Record<string, Curve>> = { '1.2.840.10045.3.1.7': 'P-256', '1.3.132.0.34': 'P-384' };
const SIGNATURES: Readonly<Record<string, Hash>> = { '1.2.840.10045.4.3.2': 'SHA-256', '1.2.840.10045.4.3.3': 'SHA-384' };
const CURVE_BYTES: Readonly<Record<Curve, number>> = { 'P-256': 32, 'P-384': 48 };
const BASIC_CONSTRAINTS = '2.5.29.19';
const MAX_CHILDREN = 32;
const MAX_DEPTH = 8;
const MAX_OID_BYTES = 32;

export const LEAF_MARKER = '1.2.840.113635.100.6.11.1';
export const INTERMEDIATE_MARKER = '1.2.840.113635.100.6.2.1';

function malformed(): never {
  throw new ProofRefused('malformed');
}

function readDer(bytes: Uint8Array, offset: number): { node: Der; end: number } {
  if (offset + 2 > bytes.length) {
    malformed();
  }
  const tag = bytes[offset];
  if ((tag & 0x1f) === 0x1f) {
    malformed();
  }
  const first = bytes[offset + 1];
  const count = first & 0x80 ? first & 0x7f : 0;
  if ((first & 0x80 && (count === 0 || count > 3)) || offset + 2 + count > bytes.length) {
    malformed();
  }
  const digits = bytes.subarray(offset + 2, offset + 2 + count);
  const length = count === 0 ? first : digits.reduce((total, byte) => total * 256 + byte, 0);
  if (count > 0 && (digits[0] === 0 || length < 0x80)) {
    malformed();
  }
  const start = offset + 2 + count;
  const end = start + length;
  if (end > bytes.length) {
    malformed();
  }
  return { node: { tag, value: bytes.subarray(start, end), whole: bytes.subarray(offset, end), depth: 0 }, end };
}

function parseDer(bytes: Uint8Array): Der {
  const { node, end } = readDer(bytes, 0);
  if (end !== bytes.length) {
    malformed();
  }
  return node;
}

function childrenFrom(bytes: Uint8Array, depth: number): Der[] {
  if (depth > MAX_DEPTH) {
    malformed();
  }
  const found: Der[] = [];
  let offset = 0;
  while (offset < bytes.length) {
    if (found.length === MAX_CHILDREN) {
      malformed();
    }
    const { node, end } = readDer(bytes, offset);
    found.push({ ...node, depth });
    offset = end;
  }
  return found;
}

function children(node: Der | undefined, tag: number = SEQUENCE): Der[] {
  const parent = expect(node, tag);
  return childrenFrom(parent.value, parent.depth + 1);
}

function expect(node: Der | undefined, tag: number): Der {
  if (node === undefined || node.tag !== tag) {
    malformed();
  }
  return node;
}

function oidOf(node: Der | undefined): string {
  const { value } = expect(node, OID);
  if (value.length === 0 || value.length > MAX_OID_BYTES || (value[value.length - 1] & 0x80) !== 0) {
    malformed();
  }
  const arcs = value.reduce<{ arcs: number[]; pending: number }>(
    ({ arcs, pending }, byte) => {
      const next = pending * 128 + (byte & 0x7f);
      return byte & 0x80 ? { arcs, pending: next } : { arcs: [...arcs, next], pending: 0 };
    },
    { arcs: [], pending: 0 },
  ).arcs;
  const [head, ...rest] = arcs;
  const top = Math.min(Math.floor(head / 40), 2);
  return [top, head - top * 40, ...rest].join('.');
}

function timeOf(node: Der | undefined): number {
  if (node === undefined || (node.tag !== UTC_TIME && node.tag !== GENERALIZED_TIME)) {
    malformed();
  }
  const written = new TextDecoder().decode(node.value);
  const pattern = node.tag === UTC_TIME ? /^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/ : /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/;
  const match = pattern.exec(written);
  if (match === null) {
    malformed();
  }
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const fullYear = node.tag === UTC_TIME ? (year >= 50 ? 1900 + year : 2000 + year) : year;
  return Date.UTC(fullYear, month - 1, day, hour, minute, second);
}

function extensionsOf(node: Der | undefined): Map<string, Uint8Array> {
  if (node === undefined) {
    return new Map();
  }
  const [list, extra] = children(node, EXTENSIONS);
  if (extra !== undefined) {
    malformed();
  }
  return new Map(
    children(list).map((extension) => {
      const parts = children(extension);
      return [oidOf(parts[0]), expect(parts[parts.length - 1], OCTET_STRING).value];
    }),
  );
}

function curveOf(spki: Der): Curve {
  const [algorithm] = children(spki);
  const [kind, parameter] = children(algorithm);
  const curve = CURVES[oidOf(parameter)];
  if (oidOf(kind) !== EC_PUBLIC_KEY || curve === undefined) {
    malformed();
  }
  return curve;
}

function bitString(node: Der | undefined): Uint8Array {
  const { value } = expect(node, BIT_STRING);
  if (value.length === 0 || value[0] !== 0) {
    malformed();
  }
  return value.subarray(1);
}

export function parseCertificate(der: Uint8Array): Certificate {
  const [tbsNode, algorithm, signature, extra] = children(parseDer(der));
  if (extra !== undefined) {
    malformed();
  }
  const tbs = children(tbsNode);
  const fields = tbs[0]?.tag === VERSION ? tbs.slice(1) : tbs;
  const [, , , validity, , spki] = fields;
  const [notBefore, notAfter] = children(validity);
  const hash = SIGNATURES[oidOf(children(algorithm)[0])];
  if (hash === undefined || spki === undefined) {
    malformed();
  }
  return {
    der,
    tbs: tbsNode.whole,
    hash,
    signature: bitString(signature),
    notBefore: timeOf(notBefore),
    notAfter: timeOf(notAfter),
    spki: expect(spki, SEQUENCE).whole,
    curve: curveOf(spki),
    extensions: extensionsOf(fields.find((field) => field.tag === EXTENSIONS)),
  };
}

function unsigned(node: Der | undefined, size: number): Uint8Array {
  const { value } = expect(node, INTEGER);
  const start = value.findIndex((byte) => byte !== 0);
  const digits = start === -1 ? new Uint8Array(0) : value.subarray(start);
  if (digits.length > size) {
    malformed();
  }
  const padded = new Uint8Array(size);
  padded.set(digits, size - digits.length);
  return padded;
}

function rawSignature(der: Uint8Array, curve: Curve): Uint8Array {
  const [r, s, extra] = children(parseDer(der));
  if (extra !== undefined) {
    malformed();
  }
  const size = CURVE_BYTES[curve];
  const raw = new Uint8Array(size * 2);
  raw.set(unsigned(r, size), 0);
  raw.set(unsigned(s, size), size);
  return raw;
}

export async function publicKey(spki: Uint8Array, curve: Curve): Promise<CryptoKey> {
  try {
    return await crypto.subtle.importKey('spki', spki, { name: 'ECDSA', namedCurve: curve }, false, ['verify']);
  } catch (error) {
    if (error instanceof DOMException) {
      return malformed();
    }
    throw error;
  }
}

export async function signedBy(certificate: Certificate, issuer: Certificate): Promise<boolean> {
  const key = await publicKey(issuer.spki, issuer.curve);
  return crypto.subtle.verify({ name: 'ECDSA', hash: certificate.hash }, key, rawSignature(certificate.signature, issuer.curve), certificate.tbs);
}

export function validAt(certificate: Certificate, at: number): boolean {
  return certificate.notBefore <= at && at <= certificate.notAfter;
}

export function isAuthority(certificate: Certificate): boolean {
  const value = certificate.extensions.get(BASIC_CONSTRAINTS);
  if (value === undefined) {
    return false;
  }
  const [flag] = children(parseDer(value));
  return flag !== undefined && flag.tag === BOOLEAN && flag.value.length === 1 && flag.value[0] === 0xff;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), (byte) => byte.toString(16).padStart(2, '0')).join('');
}
