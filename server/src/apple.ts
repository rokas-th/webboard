import type { Failure, Result } from './auth';
import { APPLE_BUNDLE_IDS, applePlanOf } from './catalogue';
import type { SourceState } from './entitlement';
import type { Environment, SourceInput } from './purchases';
import {
  INTERMEDIATE_MARKER,
  isAuthority,
  LEAF_MARKER,
  parseCertificate,
  ProofRefused,
  publicKey,
  sha256Hex,
  signedBy,
  validAt,
  type Proof,
  type ProofReason,
} from './x509';

declare global {
  namespace Cloudflare {
    interface Env {
      APPLE_IAP_KEY?: string;
      APPLE_IAP_KEY_ID?: string;
      APPLE_ISSUER_ID?: string;
    }
  }
  interface Env {
    APPLE_IAP_KEY?: string;
    APPLE_IAP_KEY_ID?: string;
    APPLE_ISSUER_ID?: string;
  }
}

export const APPLE_ROOT_SHA256 = '63343abfb89a6a03ebb57e9b3f5fa7be7c4f5c756f3017b3a8c488c3653e9179';
export const RECHECK_MS = 3_600_000;
export const GRACE_CHECK_MS = 86_400_000;
const EARLY_SIGNED_MS = 86_400_000;
const LONGEST_GRACE_MS = 28 * 86_400_000;

export const HANDLED_NOTIFICATIONS = [
  'SUBSCRIBED',
  'DID_RENEW',
  'DID_CHANGE_RENEWAL_STATUS',
  'DID_CHANGE_RENEWAL_PREF',
  'DID_FAIL_TO_RENEW',
  'GRACE_PERIOD_EXPIRED',
  'EXPIRED',
  'REFUND',
  'REFUND_REVERSED',
  'REVOKE',
  'OFFER_REDEEMED',
  'RENEWAL_EXTENDED',
] as const;

const ASK_BEFORE_WRITING: readonly string[] = ['REFUND', 'REFUND_REVERSED', 'REVOKE'];

const SUBSCRIPTION = 'Auto-Renewable Subscription';
const STORE_ENVIRONMENTS: Readonly<Record<string, Environment>> = { Production: 'production', Sandbox: 'sandbox' };
const API_BASES: Readonly<Record<Environment, string>> = {
  production: 'https://api.storekit.apple.com',
  sandbox: 'https://api.storekit-sandbox.apple.com',
};
const TRANSACTION_ID = /^[0-9]{1,32}$/;
const BEARER_TTL_S = 300;
const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: false });
const SECRET_NAMES = ['APPLE_IAP_KEY', 'APPLE_IAP_KEY_ID', 'APPLE_ISSUER_ID'] as const;

export type Fetch = (request: Request) => Promise<Response>;

export interface AppleDeps {
  rootSha256: string;
  fetch: Fetch;
}

export const PRODUCTION_APPLE: AppleDeps = { rootSha256: APPLE_ROOT_SHA256, fetch: (request) => fetch(request) };

export interface AppleSecrets {
  key: string;
  keyId: string;
  issuerId: string;
}

export interface AppleTransaction {
  transactionId: string;
  originalTransactionId: string;
  bundleId: string;
  productId: string;
  plan: string;
  environment: Environment;
  purchaseDate: number;
  expiresDate: number;
  revocationDate: number | null;
  appAccountToken: string | null;
  signedDate: number;
}

export interface AppleRenewal {
  originalTransactionId: string;
  autoRenews: boolean;
  gracePeriodExpiresDate: number | null;
  environment: Environment;
  signedDate: number;
}

export interface ApplePair {
  transaction: AppleTransaction;
  renewal: AppleRenewal | null;
}

export interface AppleNotification {
  notificationType: string;
  subtype: string | null;
  notificationUUID: string;
  signedDate: number;
  bundleId: string;
  environment: Environment;
  summary: boolean;
  signedTransactionInfo: string | null;
  signedRenewalInfo: string | null;
}

export interface AppleWrite {
  input: SourceInput;
  bundleId: string;
  eventId: string | null;
  confirmed: boolean;
}

export interface AppleState {
  state: SourceState;
  until: number;
  renews: boolean;
}

type Fields = Record<string, unknown>;

function refuse(reason: ProofReason): never {
  throw new ProofRefused(reason);
}

function bytesOf(text: string, url: boolean): Uint8Array {
  if (!(url ? /^[A-Za-z0-9_-]*$/ : /^[A-Za-z0-9+/]*={0,2}$/).test(text)) {
    return refuse('malformed');
  }
  const standard = url ? text.replaceAll('-', '+').replaceAll('_', '/') : text;
  if (standard.length % 4 === 1) {
    return refuse('malformed');
  }
  return Uint8Array.from(atob(standard.padEnd(Math.ceil(standard.length / 4) * 4, '=')), (char) => char.charCodeAt(0));
}

function isFields(value: unknown): value is Fields {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function jsonOf(bytes: Uint8Array): Fields {
  let value: unknown;
  try {
    value = JSON.parse(UTF8.decode(bytes));
  } catch (error) {
    if (error instanceof SyntaxError || error instanceof TypeError) {
      return refuse('malformed');
    }
    throw error;
  }
  return isFields(value) ? value : refuse('malformed');
}

function textField(fields: Fields, name: string): string {
  const value = fields[name];
  return typeof value === 'string' && value.length > 0 ? value : refuse('malformed');
}

function optionalText(fields: Fields, name: string): string | null {
  return fields[name] === undefined ? null : textField(fields, name);
}

function timeField(fields: Fields, name: string): number {
  const value = fields[name];
  return typeof value === 'number' && Number.isSafeInteger(value) ? value : refuse('malformed');
}

function optionalTime(fields: Fields, name: string): number | null {
  return fields[name] === undefined ? null : timeField(fields, name);
}

function transactionId(fields: Fields, name: string): string {
  const value = textField(fields, name);
  return TRANSACTION_ID.test(value) ? value : refuse('malformed');
}

function environmentOf(fields: Fields): Environment {
  const value = fields.environment;
  return typeof value === 'string' && Object.hasOwn(STORE_ENVIRONMENTS, value) ? STORE_ENVIRONMENTS[value] : refuse('wrong_environment');
}

function bundleOf(fields: Fields): string {
  const bundleId = textField(fields, 'bundleId');
  return APPLE_BUNDLE_IDS.includes(bundleId) ? bundleId : refuse('wrong_bundle');
}

async function verifiedFields(jws: string, rootSha256: string, at: number | null): Promise<Fields> {
  const parts = jws.split('.');
  if (parts.length !== 3) {
    return refuse('malformed');
  }
  const header = jsonOf(bytesOf(parts[0], true));
  if (header.alg !== 'ES256') {
    return refuse('wrong_algorithm');
  }
  const x5c = header.x5c;
  if (!Array.isArray(x5c) || !x5c.every((certificate) => typeof certificate === 'string')) {
    return refuse('malformed');
  }
  if (x5c.length !== 3) {
    return refuse('wrong_chain');
  }
  const [leafDer, intermediateDer, rootDer] = x5c.map((certificate: string) => bytesOf(certificate, false));
  if ((await sha256Hex(rootDer)) !== rootSha256.toLowerCase()) {
    return refuse('wrong_root');
  }
  const [leaf, intermediate, root] = [leafDer, intermediateDer, rootDer].map(parseCertificate);
  const payload = jsonOf(bytesOf(parts[1], true));
  const signedDate = timeField(payload, 'signedDate');
  const checkedAt = at ?? signedDate;
  if (!(await signedBy(intermediate, root)) || !(await signedBy(leaf, intermediate))) {
    return refuse('bad_chain');
  }
  if (![leaf, intermediate, root].every((certificate) => validAt(certificate, checkedAt))) {
    return refuse('expired');
  }
  if (!leaf.extensions.has(LEAF_MARKER) || !intermediate.extensions.has(INTERMEDIATE_MARKER) || !isAuthority(intermediate)) {
    return refuse('not_apple');
  }
  if (leaf.curve !== 'P-256') {
    return refuse('wrong_algorithm');
  }
  const signature = bytesOf(parts[2], true);
  const signed = new TextEncoder().encode(parts[0] + '.' + parts[1]);
  const verified =
    signature.length === 64 &&
    (await crypto.subtle.verify({ name: 'ECDSA', hash: 'SHA-256' }, await publicKey(leaf.spki, leaf.curve), signature, signed));
  return verified ? payload : refuse('bad_signature');
}

async function proven<T>(run: () => Promise<T>): Promise<Proof<T>> {
  try {
    return { ok: true, value: await run() };
  } catch (error) {
    if (error instanceof ProofRefused) {
      return { ok: false, reason: error.reason };
    }
    if (error instanceof DOMException && error.name === 'InvalidCharacterError') {
      return { ok: false, reason: 'malformed' };
    }
    throw error;
  }
}

function transactionFrom(fields: Fields): AppleTransaction {
  const bundleId = bundleOf(fields);
  const productId = textField(fields, 'productId');
  const plan = applePlanOf(productId) ?? refuse('unknown_product');
  if (fields.type !== SUBSCRIPTION) {
    return refuse('not_subscription');
  }
  const environment = environmentOf(fields);
  return {
    transactionId: transactionId(fields, 'transactionId'),
    originalTransactionId: transactionId(fields, 'originalTransactionId'),
    bundleId,
    productId,
    plan,
    environment,
    purchaseDate: timeField(fields, 'purchaseDate'),
    expiresDate: timeField(fields, 'expiresDate'),
    revocationDate: optionalTime(fields, 'revocationDate'),
    appAccountToken: optionalText(fields, 'appAccountToken')?.toLowerCase() ?? null,
    signedDate: timeField(fields, 'signedDate'),
  };
}

function renewalFrom(fields: Fields): AppleRenewal {
  const status = fields.autoRenewStatus;
  if (status !== 0 && status !== 1) {
    return refuse('malformed');
  }
  return {
    originalTransactionId: transactionId(fields, 'originalTransactionId'),
    autoRenews: status === 1,
    gracePeriodExpiresDate: optionalTime(fields, 'gracePeriodExpiresDate'),
    environment: environmentOf(fields),
    signedDate: timeField(fields, 'signedDate'),
  };
}

function notificationFrom(fields: Fields): AppleNotification {
  const summary = fields.data === undefined && isFields(fields.summary);
  const data = summary ? fields.summary : fields.data;
  if (!isFields(data)) {
    return refuse('malformed');
  }
  return {
    notificationType: textField(fields, 'notificationType'),
    subtype: optionalText(fields, 'subtype'),
    notificationUUID: textField(fields, 'notificationUUID'),
    signedDate: timeField(fields, 'signedDate'),
    bundleId: bundleOf(data),
    environment: environmentOf(data),
    summary,
    signedTransactionInfo: summary ? null : optionalText(data, 'signedTransactionInfo'),
    signedRenewalInfo: summary ? null : optionalText(data, 'signedRenewalInfo'),
  };
}

export function verifyTransaction(jws: string, rootSha256: string): Promise<Proof<AppleTransaction>> {
  return proven(async () => transactionFrom(await verifiedFields(jws, rootSha256, null)));
}

export function verifyNotification(signedPayload: string, rootSha256: string, now: number): Promise<Proof<AppleNotification>> {
  return proven(async () => notificationFrom(await verifiedFields(signedPayload, rootSha256, now)));
}

export function verifyPair(transactionJws: string, renewalJws: string | null, rootSha256: string, now: number): Promise<Proof<ApplePair>> {
  return proven(async () => {
    const transaction = transactionFrom(await verifiedFields(transactionJws, rootSha256, now));
    const renewal = renewalJws === null ? null : renewalFrom(await verifiedFields(renewalJws, rootSha256, now));
    if (renewal !== null && renewal.originalTransactionId !== transaction.originalTransactionId) {
      return refuse('wrong_transaction');
    }
    if (renewal !== null && renewal.environment !== transaction.environment) {
      return refuse('wrong_environment');
    }
    return { transaction, renewal };
  });
}

export function fromApple(transaction: AppleTransaction, renewal: AppleRenewal | null, now: number): AppleState {
  if (transaction.revocationDate !== null) {
    return { state: 'revoked', until: now, renews: false };
  }
  const graceEnd = renewal?.gracePeriodExpiresDate ?? null;
  if (graceEnd !== null && graceEnd > now) {
    return { state: 'grace', until: graceEnd, renews: false };
  }
  if (transaction.expiresDate > now) {
    return { state: 'active', until: transaction.expiresDate, renews: renewal?.autoRenews ?? false };
  }
  return { state: 'lapsed', until: transaction.expiresDate, renews: false };
}

export function ofThisPeriod(posted: AppleTransaction, current: AppleTransaction | null, now: number): boolean {
  if ((current ?? posted).expiresDate + LONGEST_GRACE_MS <= now) {
    return false;
  }
  return current === null || posted.transactionId === current.transactionId || posted.signedDate >= current.purchaseDate - EARLY_SIGNED_MS;
}

export function asksFirst(notificationType: string, transaction: AppleTransaction): boolean {
  return ASK_BEFORE_WRITING.includes(notificationType) || transaction.revocationDate !== null;
}

export function purchaseKey(originalTransactionId: string): string {
  return 'apple:' + originalTransactionId;
}

export function appleWrite(pair: ApplePair, now: number, eventAt: number, eventId: string | null, confirmed: boolean): AppleWrite {
  const { transaction, renewal } = pair;
  return {
    input: {
      id: purchaseKey(transaction.originalTransactionId),
      provider: 'apple',
      environment: transaction.environment,
      plan: transaction.plan,
      ...fromApple(transaction, renewal, now),
      providerRef: null,
      eventAt,
    },
    bundleId: transaction.bundleId,
    eventId,
    confirmed,
  };
}

function cannotAsk(error: 'apple_not_configured' | 'apple_key_refused'): Failure {
  return {
    ok: false,
    status: 500,
    error,
    message: 'The sync server cannot ask the App Store at the moment, so the purchase is not applied yet. The App Store keeps it.',
  };
}

export function appleSecrets(env: Partial<Record<(typeof SECRET_NAMES)[number], string>>): Result<AppleSecrets> {
  const missing = SECRET_NAMES.filter((name) => env[name] === undefined || env[name] === '');
  if (missing.length > 0) {
    console.error(`Apple: ${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not set. Run wrangler secret put for each.`);
    return cannotAsk('apple_not_configured');
  }
  return { ok: true, value: { key: String(env.APPLE_IAP_KEY), keyId: String(env.APPLE_IAP_KEY_ID), issuerId: String(env.APPLE_ISSUER_ID) } };
}

function base64url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replace(/=+$/, '');
}

async function signingKey(pem: string): Promise<CryptoKey> {
  const body = pem.replace(/-----(BEGIN|END) PRIVATE KEY-----/g, '').replace(/\s+/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(body)) {
    throw new Error('APPLE_IAP_KEY is not a PEM private key');
  }
  const der = Uint8Array.from(atob(body), (char) => char.charCodeAt(0));
  return crypto.subtle.importKey('pkcs8', der, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
}

export async function bearerToken(secrets: AppleSecrets, bundleId: string, now: number): Promise<string> {
  const encode = (value: unknown): string => base64url(new TextEncoder().encode(JSON.stringify(value)));
  const issuedAt = Math.floor(now / 1000);
  const head = encode({ alg: 'ES256', kid: secrets.keyId, typ: 'JWT' });
  const body = encode({ iss: secrets.issuerId, iat: issuedAt, exp: issuedAt + BEARER_TTL_S, aud: 'appstoreconnect-v1', bid: bundleId });
  const signature = await crypto.subtle.sign(
    { name: 'ECDSA', hash: 'SHA-256' },
    await signingKey(secrets.key),
    new TextEncoder().encode(head + '.' + body),
  );
  return head + '.' + body + '.' + base64url(new Uint8Array(signature));
}

function statusItem(body: unknown, originalTransactionId: string): Fields | null {
  if (!isFields(body) || !Array.isArray(body.data)) {
    return null;
  }
  return (
    body.data
      .flatMap((group: unknown) => (isFields(group) && Array.isArray(group.lastTransactions) ? group.lastTransactions : []))
      .find((item: unknown): item is Fields => isFields(item) && item.originalTransactionId === originalTransactionId) ?? null
  );
}

function unconfirmed(originalTransactionId: string, detail: string): Failure {
  console.error(`Apple: the App Store Server API does not confirm ${originalTransactionId}: ${detail}`);
  return { ok: false, status: 400, error: 'bad_proof', message: `The App Store does not confirm this purchase: ${detail}.` };
}

export async function subscriptionStatus(
  deps: AppleDeps,
  secrets: AppleSecrets,
  environment: Environment,
  bundleId: string,
  originalTransactionId: string,
  now: number,
): Promise<Result<ApplePair | null>> {
  const url = `${API_BASES[environment]}/inApps/v1/subscriptions/${originalTransactionId}`;
  const token = await bearerToken(secrets, bundleId, now);
  let response: Response;
  try {
    response = await deps.fetch(new Request(url, { headers: { Authorization: 'Bearer ' + token, Accept: 'application/json' } }));
  } catch (error) {
    if (!(error instanceof TypeError)) {
      throw error;
    }
    console.error(`Apple: the App Store Server API did not answer for ${originalTransactionId}`, error);
    return { ok: true, value: null };
  }
  if (response.status === 429 || response.status >= 500) {
    console.error(`Apple: the App Store Server API answered ${response.status} for ${originalTransactionId}`);
    return { ok: true, value: null };
  }
  if (response.status === 401 || response.status === 403) {
    console.error(
      `Apple: the App Store Server API refused the In-App Purchase key with ${response.status}. Check APPLE_IAP_KEY, APPLE_IAP_KEY_ID and APPLE_ISSUER_ID.`,
    );
    return cannotAsk('apple_key_refused');
  }
  if (response.status !== 200) {
    return unconfirmed(originalTransactionId, `the App Store answered ${response.status}`);
  }
  const text = await response.text();
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch (error) {
    if (!(error instanceof SyntaxError)) {
      throw error;
    }
    return unconfirmed(originalTransactionId, 'the answer is not JSON');
  }
  const item = statusItem(body, originalTransactionId);
  if (item === null || typeof item.signedTransactionInfo !== 'string') {
    return unconfirmed(originalTransactionId, 'the answer holds no such subscription');
  }
  const renewal = typeof item.signedRenewalInfo === 'string' ? item.signedRenewalInfo : null;
  const pair = await verifyPair(item.signedTransactionInfo, renewal, deps.rootSha256, now);
  if (!pair.ok) {
    return unconfirmed(originalTransactionId, `the answer was refused (${pair.reason})`);
  }
  if (pair.value.transaction.originalTransactionId !== originalTransactionId) {
    return unconfirmed(originalTransactionId, 'the answer is for another subscription');
  }
  return { ok: true, value: pair.value };
}

export function eventTime(pair: ApplePair): number {
  return Math.max(pair.transaction.signedDate, pair.renewal?.signedDate ?? 0);
}

export function dueAfter(input: SourceInput, confirmed: boolean, now: number): number | null {
  if (!confirmed) {
    return now + RECHECK_MS;
  }
  if (input.state === 'grace') {
    return Math.min(now + GRACE_CHECK_MS, input.until + RECHECK_MS);
  }
  return input.state === 'active' ? input.until + RECHECK_MS : null;
}
