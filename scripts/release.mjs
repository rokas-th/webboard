import { realpathSync } from "node:fs";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import { createHash, createPublicKey, verify, X509Certificate } from "node:crypto";
import { fileURLToPath } from "node:url";
import { gunzipSync, inflateRawSync } from "node:zlib";
import { basename, join } from "node:path";

import { arMember, commitIn, unpackInstaller } from "./built-from.mjs";

const SEMVER = /^\d+\.\d+\.\d+$/;
const LIMIT = 25 * 1024 * 1024;
export const BASE_URL = "https://webboard.rokass.org/releases";
const LIVE = `${BASE_URL}/latest.json`;
const FIRST_INSTALL = "WebBoard_amd64.deb";
const APP = "WebBoard.app";
const MAC_DIR = join("target", "release", "bundle", "macos");
const DEB_DIR = join("target", "release", "bundle", "deb");
const WINDOWS_DIR = join("target", "release", "bundle", "nsis");
const WINDOWS = "windows-x86_64";
/** @type {ReadonlyMap<string, (version: string) => string>} */
export const ARTIFACTS = new Map([
  ["darwin-aarch64", (version) => `WebBoard_${version}_aarch64.app.tar.gz`],
  ["linux-x86_64-deb", (version) => `WebBoard_${version}_amd64.deb`],
  [WINDOWS, (version) => `WebBoard_${version}_x64-setup.exe`],
]);
const APK_DIR = join("src-tauri", "gen", "android", "app", "build", "outputs", "apk", "universal", "release");
const GRADLE = join("src-tauri", "gen", "android", "gradle.properties");
const APK = "WebBoard.apk";
const APK_INFO = "android.json";
const WITHDRAWN = "withdrawn.json";
const LAST_ANDROID = "android";
const APPLICATION_ID = "org.rokass.webboard";
const LIBRARY = "libwebboard_lib.so";
const MIN_SDK = 29;
const RELEASES = join("server", "public", "releases");
const CONF = join("src-tauri", "tauri.conf.json");
const VERSION_TOOL = fileURLToPath(new URL("./version.mjs", import.meta.url));
const USAGE = 'usage: node scripts/release.mjs tarball | manifest <major.minor.patch> --notes "<text>" [--accept-depends] | android <major.minor.patch> | withdraw <major.minor.patch> | check [<major.minor.patch>] | verify-live';
const CHECK_USAGE = "usage: node scripts/release.mjs check [<major.minor.patch>]: the desktop version this deploy publishes, or none for a deploy that publishes no desktop release";
const WITHDRAW_USAGE = "usage: node scripts/release.mjs withdraw <major.minor.patch>: the lists offer the version before it again";
const VERIFY_USAGE = "usage: node scripts/release.mjs verify-live: after a deploy, compares every published file with this checkout's";
const PUBLISH_HINT = "a deploy that publishes a release passes its version instead: node scripts/release.mjs check <major.minor.patch>";
const VERIFY_HINT = "until it answers, nobody can tell whether the deploy put this checkout's files online";
const ANDROID_HINT = "until it answers, nobody can tell whether this deploy would take the Android download offline";
const BUILD_APK = "build it with npm run tauri -- android build --apk";
const SIGN = (file) => `run npx tauri signer sign -f ~/.tauri/webboard.key ${file}`;

class ReleaseError extends Error {}

/** @param {string} message @returns {never} */
function fail(message) {
  throw new ReleaseError(message);
}

/** @param {string} a @param {string} b */
export function compareVersions(a, b) {
  const pa = a.split(".").map(Number);
  const pb = b.split(".").map(Number);
  const i = pa.findIndex((n, k) => n !== pb[k]);
  return i === -1 ? 0 : pa[i] - pb[i];
}

/** @param {string[]} argv */
function parse(argv) {
  const opts = { command: null, version: null, notes: null, root: null, live: null, acceptDepends: false };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--notes" || a === "--root" || a === "--live") {
      i += 1;
      const value = argv[i];
      if (value === undefined) fail(`${a} needs a value`);
      if (a === "--notes") opts.notes = value;
      else if (a === "--root") opts.root = value;
      else opts.live = value;
    } else if (a === "--accept-depends") opts.acceptDepends = true;
    else if (a.startsWith("-")) fail(`unknown option ${a}`);
    else if (opts.command === null) opts.command = a;
    else if (["manifest", "android", "withdraw", "check"].includes(opts.command) && opts.version === null) opts.version = a;
    else fail(`unexpected argument ${a}`);
  }
  if (opts.live !== null && opts.command !== "check" && opts.command !== "verify-live") fail("only check and verify-live take --live");
  if (opts.acceptDepends && opts.command !== "manifest") fail("only manifest takes --accept-depends");
  if (opts.command === "manifest") {
    if (opts.version === null || !SEMVER.test(opts.version)) fail('usage: node scripts/release.mjs manifest <major.minor.patch> --notes "<text>"');
    if (opts.notes === null || opts.notes.trim() === "") fail('manifest needs --notes "<text>": the release notes the update line and latest.json carry');
  } else if (opts.command === "tarball") {
    if (opts.notes !== null) fail("tarball takes no --notes");
  } else if (opts.command === "android") {
    if (opts.version === null || !SEMVER.test(opts.version)) fail("usage: node scripts/release.mjs android <major.minor.patch>");
    if (opts.notes !== null) fail("android takes no --notes");
  } else if (opts.command === "withdraw") {
    if (opts.version === null || !SEMVER.test(opts.version) || opts.notes !== null) fail(WITHDRAW_USAGE);
  } else if (opts.command === "check") {
    if (opts.version !== null && !SEMVER.test(opts.version)) fail(CHECK_USAGE);
    if (opts.notes !== null) fail("check takes no --notes");
  } else if (opts.command === "verify-live") {
    if (opts.notes !== null) fail(VERIFY_USAGE);
  } else {
    fail(USAGE);
  }
  return opts;
}

/** @param {string} path */
async function exists(path) {
  return stat(path).then(
    () => true,
    (e) => {
      if (e.code === "ENOENT") return false;
      throw e;
    },
  );
}

/** @param {string} root @param {string} version */
function checkRepoVersion(root, version) {
  const r = spawnSync(process.execPath, [VERSION_TOOL, "--check", version, "--root", root], { encoding: "utf8" });
  if (r.error !== undefined) throw r.error;
  if (r.status !== 0) {
    fail(`${version} is not the version every place in ${root} carries (npm run version:check):\n${r.stderr.trim()}\nBump with node scripts/version.mjs ${version}, commit, and build again.`);
  }
}

/** @param {string} root */
function repoVersion(root) {
  const r = spawnSync(process.execPath, [VERSION_TOOL, "--check", "--root", root], { encoding: "utf8" });
  if (r.error !== undefined) throw r.error;
  if (r.status !== 0) fail(`the version places in ${root} disagree (npm run version:check):\n${r.stderr.trim()}`);
  const m = /agree on (\d+\.\d+\.\d+)/.exec(r.stdout);
  if (m === null) fail(`version.mjs --check printed no version: ${r.stdout.trim()}`);
  return m[1];
}

const TRUSTED = "trusted comment: ";

/** @param {string} text @param {string} what */
function minisignLines(text, what) {
  const lines = Buffer.from(text.trim(), "base64").toString("utf8").split("\n");
  if (!lines[0].startsWith("untrusted comment:") || lines[1] === undefined) fail(`${what} is not a base64 minisign file`);
  return lines;
}

/** @param {Buffer} raw */
const keyIdOf = (raw) => raw.subarray(2, 10).toString("hex").toUpperCase();

/** @param {string} root */
export async function pubkeyOf(root) {
  const conf = JSON.parse(await readFile(join(root, CONF), "utf8"));
  const pubkey = conf?.plugins?.updater?.pubkey;
  if (typeof pubkey !== "string" || pubkey.trim() === "") {
    fail(`plugins.updater.pubkey in ${join(root, CONF)} is empty: generate a key pair with npx tauri signer generate -w ~/.tauri/webboard.key, put the content of ~/.tauri/webboard.key.pub there, commit, and build again.`);
  }
  const what = `plugins.updater.pubkey in ${CONF}`;
  const raw = Buffer.from(minisignLines(pubkey, what)[1].trim(), "base64");
  if (raw.length !== 42) fail(`${what} is ${raw.length} bytes, not a 42-byte minisign public key`);
  const algorithm = raw.subarray(0, 2).toString("latin1");
  if (algorithm !== "Ed") fail(`${what} is a minisign key of algorithm ${JSON.stringify(algorithm)}, not "Ed"`);
  return {
    id: keyIdOf(raw),
    key: createPublicKey({ key: { kty: "OKP", crv: "Ed25519", x: raw.subarray(10).toString("base64url") }, format: "jwk" }),
  };
}

/** @param {Buffer} block @param {number} at @param {number} len */
function field(block, at, len) {
  const raw = block.subarray(at, at + len);
  const end = raw.indexOf(0);
  return raw.subarray(0, end === -1 ? len : end).toString("utf8");
}

/** @param {Buffer} body */
function paxPath(body) {
  const records = body.toString("utf8").split("\n").filter((r) => r !== "");
  const path = records.map((r) => r.slice(r.indexOf(" ") + 1)).find((kv) => kv.startsWith("path="));
  return path === undefined ? null : path.slice("path=".length);
}

/** @param {Buffer} gz @returns {string[]} */
export const tarNames = (gz) => tarFiles(gz).map((f) => f.name);

/** @param {Buffer} gz @returns {{ name: string, body: Buffer }[]} */
function tarFiles(gz) {
  const buf = gunzipSync(gz);
  const files = [];
  let next = null;
  let off = 0;
  while (off + 512 <= buf.length) {
    const block = buf.subarray(off, off + 512);
    if (block.every((b) => b === 0)) return files;
    if ((block[124] & 0x80) !== 0) throw new Error(`tar entry at byte ${off} has a base-256 size, over any file a release holds`);
    const sizeText = block.subarray(124, 136).toString("latin1").replace(/^[\0 ]+|[\0 ]+$/g, "");
    if (!/^[0-7]*$/.test(sizeText)) throw new Error(`tar entry at byte ${off} has the size field ${JSON.stringify(sizeText)}, which is not octal digits`);
    const size = sizeText === "" ? 0 : parseInt(sizeText, 8);
    const type = String.fromCharCode(block[156]);
    const body = buf.subarray(off + 512, off + 512 + size);
    off += 512 + Math.ceil(size / 512) * 512;
    if (type === "x") next = paxPath(body) ?? next;
    else if (type === "L") next = field(body, 0, body.length);
    else if (type !== "g") {
      const prefix = block.subarray(257, 263).toString("latin1") === "ustar\0" ? field(block, 345, 155) : "";
      const name = field(block, 0, 100);
      files.push({ name: next ?? (prefix === "" ? name : `${prefix}/${name}`), body });
      next = null;
    }
  }
  throw new Error(`the tarball ends at byte ${off} without its end-of-archive blocks`);
}

/** @param {string} file */
export async function tarEntries(file) {
  const gz = await readFile(file);
  try {
    return tarNames(gz);
  } catch (e) {
    fail(`${file} is not a gzip tarball WebBoard can read: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** @param {string} file */
async function checkTarball(file) {
  const entries = await tarEntries(file);
  const fix = "make it again with node scripts/release.mjs tarball";
  if (entries.length === 0) fail(`${file} is empty: ${fix}`);
  const outside = entries.filter((e) => e !== APP && e !== `${APP}/` && !e.startsWith(`${APP}/`));
  if (outside.length > 0) fail(`${file} holds ${outside[0]}, outside its one top-level entry ${APP}/: ${fix}`);
  const doubles = entries.filter((e) => e.split("/").some((part) => part.startsWith("._")));
  if (doubles.length > 0) fail(`${file} holds the AppleDouble entry ${doubles[0]}: ${fix} (it sets COPYFILE_DISABLE=1 and --no-mac-metadata)`);
}

/** @param {string} dir @param {(name: string) => boolean} keep @param {string} what */
async function atMostOneFile(dir, keep, what) {
  const names = (await exists(dir)) ? (await readdir(dir)).filter(keep) : [];
  if (names.length > 1) fail(`${dir} holds ${names.length} ${what} files (${names.join(", ")}): remove all but the one to publish`);
  return names.length === 0 ? null : join(dir, names[0]);
}

/** @param {string} dir @param {(name: string) => boolean} keep @param {string} what @param {string} fix */
async function onlyFile(dir, keep, what, fix) {
  return (await atMostOneFile(dir, keep, what)) ?? fail(`no ${what} in ${dir}: ${fix}`);
}

/** @param {string} root */
async function windowsInstaller(root) {
  const dir = join(root, WINDOWS_DIR);
  const file = await atMostOneFile(dir, (n) => n.endsWith(".exe"), ".exe");
  if (file === null) {
    const sig = await atMostOneFile(dir, (n) => n.endsWith(".exe.sig"), ".exe.sig");
    if (sig !== null) fail(`${sig} has no installer beside it: put the installer it signs into ${dir}, or remove it to publish without Windows`);
    return null;
  }
  if (!file.endsWith("_x64-setup.exe")) fail(`${file} is not the x64 installer (*_x64-setup.exe) of the "Windows installer" workflow`);
  return file;
}

/** @param {string} file @param {string} version */
function versionInName(file, version) {
  const m = /_(\d+\.\d+\.\d+)_/.exec(basename(file));
  if (m === null) fail(`${file} carries no version in its name`);
  if (m[1] !== version) fail(`${file} is version ${m[1]}, not ${version}: build ${version} and take that artifact`);
}

/** @typedef {{ id: string, key: import("node:crypto").KeyObject }} Pubkey */

/** @param {string} file @param {Pubkey} pubkey */
async function signatureOf(file, pubkey) {
  const sig = `${file}.sig`;
  if (!(await exists(sig))) fail(`${sig} is missing: ${SIGN(file)}`);
  const text = (await readFile(sig, "utf8")).trim();
  await checkSignature(text, sig, file, pubkey, SIGN(file));
  return text;
}

/** @param {string} text @param {string} sig @param {string} file @param {Pubkey} pubkey @param {string} fix */
export async function checkSignature(text, sig, file, pubkey, fix) {
  const lines = minisignLines(text, sig);
  const raw = Buffer.from(lines[1].trim(), "base64");
  if (raw.length !== 74) fail(`${sig} holds a ${raw.length}-byte signature, not minisign's 74 bytes: ${fix}`);
  const id = keyIdOf(raw);
  if (id !== pubkey.id) {
    fail(`${sig} was signed with key ${id}, but the pubkey in ${CONF} is key ${pubkey.id}: ${fix} with the key whose .pub is in ${CONF}`);
  }
  const algorithm = raw.subarray(0, 2).toString("latin1");
  if (algorithm !== "ED") {
    fail(`${sig} uses the minisign algorithm ${JSON.stringify(algorithm)}; only the prehashed "ED" that tauri signer writes is accepted: ${fix}`);
  }
  const signature = raw.subarray(10);
  const digest = createHash("blake2b512").update(await readFile(file)).digest();
  if (!verify(null, digest, pubkey.key, signature)) {
    fail(`${sig} is not a signature of ${file} by the key in ${CONF} (it was made for another file or another build of it): ${fix}`);
  }
  const trusted = lines[2] ?? "";
  if (!trusted.startsWith(TRUSTED) || lines[3] === undefined) fail(`${sig} has no trusted comment and global signature: ${fix}`);
  const global = Buffer.from(lines[3].trim(), "base64");
  if (!verify(null, Buffer.concat([signature, Buffer.from(trusted.slice(TRUSTED.length), "utf8")]), pubkey.key, global)) {
    fail(`${sig}'s trusted comment does not match its global signature, so the .sig was edited after signing: ${fix}`);
  }
}

const APK_SCHEMES = new Map([
  [0x7109871a, "v2"],
  [0xf05368c0, "v3"],
  [0x1b93ad61, "v3.1"],
]);
const APK_HASHES = new Map([
  [0x0103, "sha256"],
  [0x0104, "sha512"],
  [0x0201, "sha256"],
  [0x0202, "sha512"],
]);
const APK_CHUNK = 1024 * 1024;

/** @param {Buffer} buf @returns {[Buffer, Buffer]} the length-prefixed field buf starts with, and the rest */
function cut(buf) {
  const end = 4 + buf.readUInt32LE(0);
  if (end > buf.length) throw new Error("a field of its signing block runs past the end");
  return [buf.subarray(4, end), buf.subarray(end)];
}

/** @param {Buffer} buf */
function cutAll(buf) {
  const found = [];
  let rest = buf;
  while (rest.length > 0) {
    const [one, after] = cut(rest);
    found.push(one);
    rest = after;
  }
  return found;
}

/** @param {Buffer} apk */
function zipEnd(apk) {
  let end = apk.length - 22;
  while (end >= 0 && (apk.readUInt32LE(end) !== 0x06054b50 || end + 22 + apk.readUInt16LE(end + 20) !== apk.length)) end -= 1;
  if (end < 0) throw new Error("it is no zip file: it has no End of Central Directory");
  return end;
}

/** @param {Buffer} apk @returns {Map<string, { method: number, size: number, at: number }>} */
function zipEntries(apk) {
  const end = zipEnd(apk);
  const entries = new Map();
  let at = apk.readUInt32LE(end + 16);
  while (at < end) {
    if (apk.readUInt32LE(at) !== 0x02014b50) throw new Error(`its zip directory has no entry at byte ${at}`);
    const name = at + 46;
    const after = name + apk.readUInt16LE(at + 28);
    entries.set(apk.subarray(name, after).toString("utf8"), { method: apk.readUInt16LE(at + 10), size: apk.readUInt32LE(at + 20), at: apk.readUInt32LE(at + 42) });
    at = after + apk.readUInt16LE(at + 30) + apk.readUInt16LE(at + 32);
  }
  return entries;
}

/** @param {Buffer} apk @param {{ method: number, size: number, at: number }} entry */
function zipContent(apk, entry) {
  if (apk.readUInt32LE(entry.at) !== 0x04034b50) throw new Error(`its zip holds no file at byte ${entry.at}`);
  const start = entry.at + 30 + apk.readUInt16LE(entry.at + 26) + apk.readUInt16LE(entry.at + 28);
  const packed = apk.subarray(start, start + entry.size);
  if (entry.method === 0) return packed;
  if (entry.method === 8) return inflateRawSync(packed);
  throw new Error(`its zip uses the packing method ${entry.method}`);
}

/** @param {Buffer} apk */
function apkParts(apk) {
  const end = zipEnd(apk);
  const directory = apk.readUInt32LE(end + 16);
  if (directory < 32 || apk.subarray(directory - 16, directory).toString("latin1") !== "APK Sig Block 42") return { signed: [], schemes: [] };
  const size = apk.readBigUInt64LE(directory - 24);
  const start = directory - Number(size) - 8;
  if (apk.readBigUInt64LE(start) !== size) throw new Error("its signing block gives two sizes");
  const schemes = [];
  let at = start + 8;
  while (at < directory - 24) {
    const next = at + 8 + Number(apk.readBigUInt64LE(at));
    const name = APK_SCHEMES.get(apk.readUInt32LE(at + 8));
    if (name !== undefined) schemes.push({ name, block: apk.subarray(at + 12, next) });
    at = next;
  }
  const tail = Buffer.from(apk.subarray(end));
  tail.writeUInt32LE(start, 16);
  return { signed: [apk.subarray(0, start), apk.subarray(directory, end), tail], schemes };
}

/** @param {string} hash @param {Buffer[]} signed */
function apkDigest(hash, signed) {
  const digest = (mark, count, data) => {
    const head = Buffer.alloc(5, mark);
    head.writeUInt32LE(count, 1);
    return createHash(hash).update(head).update(data).digest();
  };
  const chunks = signed.flatMap((part) => Array.from({ length: Math.ceil(part.length / APK_CHUNK) }, (_, i) => part.subarray(i * APK_CHUNK, (i + 1) * APK_CHUNK)));
  return digest(0x5a, chunks.length, Buffer.concat(chunks.map((c) => digest(0xa5, c.length, c))));
}

/** @param {Buffer} apk @returns {X509Certificate[]} the certificate behind every signature scheme block, each signature verified */
export function apkSigners(apk) {
  const { signed, schemes } = apkParts(apk);
  return schemes.map(({ name, block }) => {
    const signers = cutAll(cut(block)[0]);
    if (signers.length !== 1) throw new Error(`its ${name} block holds ${signers.length} signers, not one`);
    const [data, afterData] = cut(signers[0]);
    const [digests, afterDigests] = cut(data);
    const certificate = new X509Certificate(cutAll(cut(afterDigests)[0])[0]);
    const signatures = cutAll(cut(name === "v2" ? afterData : afterData.subarray(8))[0]);
    const signature = signatures.find((s) => APK_HASHES.has(s.readUInt32LE(0)));
    if (signature === undefined) throw new Error(`its ${name} block holds no RSA or ECDSA signature with SHA-256 or SHA-512`);
    const algorithm = signature.readUInt32LE(0);
    const hash = APK_HASHES.get(algorithm);
    if (!verify(hash, data, certificate.publicKey, cut(signature.subarray(4))[0])) throw new Error(`its ${name} signature was not made with its certificate's key`);
    const digest = cutAll(digests).find((d) => d.readUInt32LE(0) === algorithm);
    if (digest === undefined || !cut(digest.subarray(4))[0].equals(apkDigest(hash, signed))) throw new Error(`it was changed after its ${name} signature was made`);
    return certificate;
  });
}

/** @param {string} root @param {string} name */
async function gradleProperty(root, name) {
  const file = join(root, GRADLE);
  const line = (await readFile(file, "utf8")).split(/\r?\n/).find((l) => l.startsWith(`${name}=`));
  return line === undefined ? fail(`${file} has no ${name}`) : line.slice(name.length + 1).trim();
}

/** @param {string} text */
const plainHex = (text) => text.replaceAll(":", "").toLowerCase();

/** @param {string} root */
async function pinnedCertificate(root) {
  const pin = await gradleProperty(root, "webboard.certificate");
  const how = "print the release key's certificate with keytool -list -v -keystore <keystore> -alias <alias>, put its SHA256 fingerprint there, and commit";
  if (pin === "") fail(`webboard.certificate in ${join(root, GRADLE)} is empty: ${how}`);
  if (!/^[0-9a-f]{64}$/.test(plainHex(pin))) fail(`webboard.certificate in ${join(root, GRADLE)} is ${JSON.stringify(pin)}, not a SHA-256 fingerprint: ${how}`);
  return pin;
}

/** @param {string} file @param {Buffer} apk @param {string} pin */
function checkApkSignature(file, apk, pin) {
  const again = `sign with the release key (keystore.properties beside ${GRADLE}) and build again`;
  const signers = (() => {
    try {
      return apkSigners(apk);
    } catch (e) {
      fail(`${file} fails the signature check: ${reason(e)}`);
    }
  })();
  if (signers.length === 0) fail(`${file} has no APK Signature Scheme v2 or v3 block: ${again}`);
  const other = signers.find((c) => plainHex(c.fingerprint256) !== plainHex(pin));
  if (other !== undefined) fail(`${file} was signed with the certificate ${other.fingerprint256}, but webboard.certificate in ${GRADLE} is ${pin}: ${again}`);
}

/** @param {string} root @param {string} file @param {Buffer} apk */
async function checkProcessorTypes(root, file, apk) {
  const list = await gradleProperty(root, "abiList");
  if (list === "") fail(`abiList in ${join(root, GRADLE)} is empty: name the processor types the APK is built for`);
  const names = zipEntries(apk);
  const missing = list.split(",").map((abi) => abi.trim()).filter((abi) => !names.has(`lib/${abi}/${LIBRARY}`));
  if (missing.length > 0) fail(`${file} has no ${LIBRARY} for ${missing.join(", ")}, which abiList in ${GRADLE} names: ${BUILD_APK} without --target`);
}

/** @param {string} root @param {string} version */
async function releaseApk(root, version) {
  const dir = join(root, APK_DIR);
  const file = await onlyFile(dir, (n) => n.endsWith(".apk"), ".apk", BUILD_APK);
  const info = join(dir, "output-metadata.json");
  if (!(await exists(info))) fail(`${info} is missing: ${BUILD_APK}`);
  const data = parseJson(await readFile(info, "utf8"), info);
  const elements = Array.isArray(data?.elements) ? data.elements : [];
  if (elements.length !== 1 || elements[0].outputFile !== basename(file)) fail(`${info} does not describe ${file} alone: ${BUILD_APK}`);
  if (data.applicationId !== APPLICATION_ID) fail(`${info} names the application ${JSON.stringify(data.applicationId)}, not ${APPLICATION_ID}`);
  const { versionName, versionCode } = elements[0];
  if (versionName !== version) fail(`${info} names version ${JSON.stringify(versionName)}, not ${version}: ${BUILD_APK} at ${version}`);
  const build = await gradleProperty(root, "webboard.build");
  if (!/^[1-9]\d?$/.test(build)) fail(`webboard.build in ${join(root, GRADLE)} is ${JSON.stringify(build)}, not a number from 1 to 99`);
  const [major, minor, patch] = version.split(".").map(Number);
  const wanted = (major * 1_000_000 + minor * 1000 + patch) * 100 + Number(build);
  if (versionCode !== wanted) fail(`${info} gives the version code ${JSON.stringify(versionCode)}, not ${wanted}, which ${version} with webboard.build ${build} has: ${BUILD_APK}`);
  if (basename(file).includes("unsigned")) fail(`${file} is unsigned: put the release key into keystore.properties beside ${GRADLE} and build again`);
  return { file, versionCode };
}

/** @param {string} file */
async function underLimit(file) {
  const size = (await stat(file)).size;
  if (size > LIMIT) fail(`${file} is ${size} bytes, over the 25 MiB (${LIMIT} bytes) a Workers static asset may be`);
}

/** @param {{ name: string, body: Buffer }[]} files @param {string} wanted */
function fileIn(files, wanted) {
  const file = files.find((f) => f.name.replace(/^\.\//, "") === wanted);
  if (file === undefined) throw new Error(`it holds no ${wanted}`);
  return file.body;
}

/** @type {ReadonlyMap<string, (bytes: Buffer) => Buffer[]>} */
const PROGRAMS = new Map([
  [".app.tar.gz", (bytes) => [fileIn(tarFiles(bytes), `${APP}/Contents/MacOS/webboard`)]],
  [".deb", (bytes) => [fileIn(tarFiles(arMember(bytes, "data.tar.gz")), "usr/bin/webboard")]],
  [".exe", (bytes) => [unpackInstaller(bytes)]],
  [".apk", (bytes) => {
    const libraries = [...zipEntries(bytes)].filter(([name]) => name.startsWith("lib/") && name.endsWith(`/${LIBRARY}`));
    if (libraries.length === 0) throw new Error(`it holds no ${LIBRARY}`);
    return libraries.map(([, entry]) => zipContent(bytes, entry));
  }],
]);

/** @param {string} file @param {string} fix */
async function commitOf(file, fix = "commit everything and build it again") {
  const programs = [...PROGRAMS].find(([end]) => file.endsWith(end))?.[1];
  if (programs === undefined) throw new Error(`${file} is of no kind a commit is read from`);
  const bytes = await readFile(file);
  const commits = (() => {
    try {
      return [...new Set(programs(bytes).map(commitIn))];
    } catch (e) {
      fail(`the commit of ${file} cannot be taken: ${reason(e)}; ${fix}`);
    }
  })();
  if (commits.length > 1) fail(`${file} holds programs of different commits: ${commits.join(", ")}; ${fix}`);
  return commits[0];
}

/** @param {string[]} files */
async function oneCommit(files) {
  const commits = [];
  for (const file of files) commits.push({ file, commit: await commitOf(file) });
  if (new Set(commits.map((c) => c.commit)).size > 1) {
    fail(`the files were not built from one commit:\n${commits.map((c) => `  ${c.commit}  ${c.file}`).join("\n")}\nBuild all of them from the same one.`);
  }
  return commits[0].commit;
}

const now = () => new Date().toISOString().replace(/\.\d{3}Z$/, "Z");

/** @param {Buffer} bytes */
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

/** @param {string} path @param {Buffer | string} content */
async function put(path, content) {
  await writeFile(`${path}.tmp`, content);
  await rename(`${path}.tmp`, path);
}

/** @param {string} releases @returns {Promise<string[]>} */
async function withdrawnVersions(releases) {
  const file = join(releases, WITHDRAWN);
  if (!(await exists(file))) return [];
  const list = parseJson(await readFile(file, "utf8"), file)?.versions;
  if (!Array.isArray(list) || !list.every((v) => typeof v === "string" && SEMVER.test(v))) fail(`${file} names no list of versions: restore it, or a withdrawn version could be published again`);
  return list;
}

/** @param {string[]} withdrawn @param {string} version */
function aboveWithdrawn(withdrawn, version) {
  const over = withdrawn.filter((v) => compareVersions(v, version) >= 0);
  if (over.includes(version)) fail(`${version} was withdrawn and cannot be published again: publish a version above it`);
  if (over.length > 0) fail(`${over.join(", ")} was withdrawn, and ${version} is below it: publish a version above it`);
}

/** @param {string} releases */
const heldVersions = async (releases) => (await readdir(releases, { withFileTypes: true })).filter((d) => d.isDirectory() && SEMVER.test(d.name)).map((d) => d.name);

/** @param {string} releases @param {string} version @returns {Promise<string | null>} the version whose list is kept for withdraw */
async function keepLatest(releases, version) {
  const file = join(releases, "latest.json");
  if (!(await exists(file))) return null;
  const text = await readFile(file, "utf8");
  const held = offered(text, file).version;
  if (held === version || !(await exists(join(releases, held)))) return null;
  await put(join(releases, held, "latest.json"), text);
  return held;
}

/** @param {string} deb @returns {Promise<string[]>} */
async function dependsOf(deb) {
  const bytes = await readFile(deb);
  const control = (() => {
    try {
      return fileIn(tarFiles(arMember(bytes, "control.tar.gz")), "control").toString("utf8");
    } catch (e) {
      fail(`the Depends of ${deb} cannot be read: ${reason(e)}`);
    }
  })();
  const line = /^Depends:(.*(?:\n[ \t].*)*)/m.exec(control);
  return line === null ? [] : line[1].split(",").map((d) => d.replace(/\s+/g, " ").trim()).filter((d) => d !== "").sort();
}

/** @param {string} deb @param {string} before @param {boolean} accepted @returns {Promise<string>} */
async function checkDepends(deb, before, accepted) {
  const accept = "add --accept-depends to publish it all the same";
  if (!(await exists(before))) {
    if (accepted) return `not compared, ${before} is missing (accepted)`;
    fail(`${before} is missing, so nothing can say whether ${deb} needs packages the version before did not: put it back, or ${accept}`);
  }
  const [now, then] = [await dependsOf(deb), await dependsOf(before)];
  const difference = [...now.filter((d) => !then.includes(d)).map((d) => `+ ${d}`), ...then.filter((d) => !now.includes(d)).map((d) => `- ${d}`)];
  if (difference.length === 0) return `the same as in ${before}`;
  if (!accepted) {
    fail(`Depends of ${deb} is not that of ${before}:\n${difference.map((d) => `  ${d}`).join("\n")}\nAn update on Linux runs dpkg -i, which installs no new package: with one missing, the update leaves WebBoard not configured. Build without the new one, or ${accept}.`);
  }
  return `changed and accepted: ${difference.join(", ")}`;
}

/** @param {string} root @param {string} version @param {string} notes @param {boolean} acceptDepends */
async function manifest(root, version, notes, acceptDepends) {
  checkRepoVersion(root, version);
  const pubkey = await pubkeyOf(root);
  const tarball = await onlyFile(join(root, MAC_DIR), (n) => n.endsWith("_aarch64.app.tar.gz"), "macOS update tarball (*_aarch64.app.tar.gz)", "run node scripts/release.mjs tarball after the Mac build");
  const deb = await onlyFile(join(root, DEB_DIR), (n) => n.endsWith(".deb"), ".deb", "build it on a Linux machine with npm run tauri build and copy the .deb into this folder");
  const windows = await windowsInstaller(root);
  versionInName(tarball, version);
  versionInName(deb, version);
  await underLimit(tarball);
  await underLimit(deb);
  if (windows !== null) {
    versionInName(windows, version);
    await underLimit(windows);
  }
  await checkTarball(tarball);
  const macSig = await signatureOf(tarball, pubkey);
  const debSig = await signatureOf(deb, pubkey);
  const windowsSig = windows === null ? null : await signatureOf(windows, pubkey);

  const releases = join(root, RELEASES);
  const phone = (await exists(join(releases, APK_INFO))) ? await heldAndroid(releases) : null;
  const together = phone?.version === version ? [join(releases, APK)] : [];
  const commit = await oneCommit([tarball, deb, ...(windows === null ? [] : [windows]), ...together]);
  await mkdir(releases, { recursive: true });
  const withdrawn = await withdrawnVersions(releases);
  aboveWithdrawn(withdrawn, version);
  const versions = await heldVersions(releases);
  const newer = versions.filter((v) => compareVersions(v, version) > 0);
  if (newer.length > 0) fail(`${releases} already holds ${newer.join(", ")}, newer than ${version}: publish a version above it`);
  const older = versions.filter((v) => compareVersions(v, version) < 0).sort(compareVersions);
  const previous = older.filter((v) => !withdrawn.includes(v)).at(-1);
  const dropped = older.filter((v) => v !== previous);

  const depends = previous === undefined ? "not compared, no version before it is kept" : await checkDepends(deb, join(releases, previous, `WebBoard_${previous}_amd64.deb`), acceptDepends);
  await keepLatest(releases, version);
  const wayBack = previous !== undefined && (await exists(join(releases, previous, "latest.json")));

  const dir = join(releases, version);
  await rm(dir, { recursive: true, force: true });
  await mkdir(dir, { recursive: true });
  await copyFile(tarball, join(dir, basename(tarball)));
  await copyFile(deb, join(dir, basename(deb)));
  if (windows !== null) await copyFile(windows, join(dir, basename(windows)));
  await copyFile(deb, join(releases, `${FIRST_INSTALL}.tmp`));
  await rename(join(releases, `${FIRST_INSTALL}.tmp`), join(releases, FIRST_INSTALL));
  const latest = {
    version,
    notes,
    pub_date: now(),
    platforms: {
      "darwin-aarch64": { signature: macSig, url: `${BASE_URL}/${version}/${basename(tarball)}` },
      "linux-x86_64-deb": { signature: debSig, url: `${BASE_URL}/${version}/${basename(deb)}` },
      ...(windows === null ? {} : { [WINDOWS]: { signature: windowsSig, url: `${BASE_URL}/${version}/${basename(windows)}` } }),
    },
  };
  await put(join(releases, "latest.json"), `${JSON.stringify(latest, null, 2)}\n`);
  await Promise.all(dropped.map((v) => rm(join(releases, v), { recursive: true })));

  process.stdout.write(`release: ${join(releases, "latest.json")} offers ${version}\n`);
  process.stdout.write(`  darwin-aarch64    ${latest.platforms["darwin-aarch64"].url}\n`);
  process.stdout.write(`  linux-x86_64-deb  ${latest.platforms["linux-x86_64-deb"].url}\n`);
  process.stdout.write(`  ${WINDOWS}    ${windows === null ? `not in this release: no installer in ${join(root, WINDOWS_DIR)}` : latest.platforms[WINDOWS].url}\n`);
  process.stdout.write(`  first install     ${BASE_URL}/${FIRST_INSTALL}\n`);
  process.stdout.write(`  kept ${[version, ...(previous === undefined ? [] : [previous])].join(", ")}${dropped.length === 0 ? "" : `; removed ${dropped.join(", ")}`}\n`);
  process.stdout.write(`  Depends of the .deb: ${depends}\n`);
  process.stdout.write(`  built from ${commit}${together.length === 0 ? "" : ", as is the Android app of this version"}\n`);
  process.stdout.write(wayBack ? `  withdraw ${version} would offer ${previous} again\n` : `  no way back: ${previous === undefined ? "no version before it is kept" : `no list of ${previous} is kept`}, so withdraw ${version} would refuse\n`);
  process.stdout.write(`  next: git tag v${version} ${commit}\n`);
}

/** @param {string} root @param {string} version */
async function android(root, version) {
  checkRepoVersion(root, version);
  const pin = await pinnedCertificate(root);
  const { file, versionCode } = await releaseApk(root, version);
  await underLimit(file);
  const apk = await readFile(file);
  checkApkSignature(file, apk, pin);
  await checkProcessorTypes(root, file, apk);
  const commit = await commitOf(file);

  const releases = join(root, RELEASES);
  const list = join(releases, "latest.json");
  const desktop = (await exists(list)) ? offered(await readFile(list, "utf8"), list).version : null;
  if (desktop === version) {
    const deb = join(releases, version, `WebBoard_${version}_amd64.deb`);
    const other = await commitOf(deb, `${file} cannot be published beside it: raise the version`);
    if (other !== commit) fail(`${file} was built from ${commit}, but the desktop files of ${version} in ${releases} from ${other}: build it from ${other}, or raise the version`);
  }
  const info = join(releases, APK_INFO);
  aboveWithdrawn(await withdrawnVersions(releases), version);
  let replaced = null;
  if (await exists(info)) {
    const held = offeredAndroid(await readFile(info, "utf8"), info);
    replaced = held.version;
    if (held.versionCode > versionCode) fail(`${info} already offers ${androidName(held)}, newer than ${versionCode}: publish a version above it, or the same one with a higher webboard.build in ${GRADLE}`);
  }
  const offer = {
    version,
    versionCode,
    size: apk.length,
    sha256: sha256(apk),
    minSdk: MIN_SDK,
    pub_date: now(),
  };
  await mkdir(releases, { recursive: true });
  if (replaced !== null && replaced !== version) {
    await heldAndroid(releases);
    const last = join(releases, LAST_ANDROID);
    await rm(last, { recursive: true, force: true });
    await mkdir(last);
    await copyFile(join(releases, APK), join(last, APK));
    await copyFile(info, join(last, APK_INFO));
  }
  await put(join(releases, APK), apk);
  await put(info, `${JSON.stringify(offer, null, 2)}\n`);

  process.stdout.write(`release: ${info} offers ${androidName(offer)}, built from ${commit}\n`);
  process.stdout.write("for the website:\n");
  process.stdout.write(`  address  ${BASE_URL}/${APK}\n`);
  process.stdout.write(`  version  ${version}\n`);
  process.stdout.write(`  size     ${offer.size} bytes\n`);
  process.stdout.write(`  SHA-256  ${offer.sha256}\n`);
}

/** @param {string} text @param {string} where */
function parseJson(text, where) {
  try {
    return JSON.parse(text);
  } catch (e) {
    fail(`${where} is not JSON: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** @param {string} text @param {string} where */
export function offered(text, where) {
  const data = parseJson(text, where);
  const version = data?.version;
  if (typeof version !== "string" || !SEMVER.test(version)) fail(`${where} carries no major.minor.patch version: ${JSON.stringify(version) ?? "none"}`);
  return data;
}

/** @param {string} text @param {string} where */
function offeredAndroid(text, where) {
  const data = offered(text, where);
  if (!Number.isInteger(data.versionCode) || data.versionCode < 1) fail(`${where} carries no version code: ${JSON.stringify(data.versionCode) ?? "none"}`);
  return data;
}

/** @param {{ version: string, versionCode: number }} offer */
const androidName = (offer) => `Android ${offer.version} (version code ${offer.versionCode})`;

/** @param {unknown} e */
function reason(e) {
  if (!(e instanceof Error)) return String(e);
  return e.cause instanceof Error ? `${e.message} (${e.cause.message})` : e.message;
}

/** @param {string} url @param {string} hint */
export async function get(url, hint, ms = 20_000) {
  return fetch(url, { signal: AbortSignal.timeout(ms) }).catch((e) => fail(`could not read ${url}: ${reason(e)}; ${hint}`));
}

/** @param {string} url */
async function liveVersion(url) {
  const res = await get(url, PUBLISH_HINT);
  if (res.status !== 200) fail(`${url} answered ${res.status}, not 200; ${PUBLISH_HINT}`);
  return offered(await res.text(), url).version;
}

/** @param {string} url */
async function liveAndroid(url) {
  const res = await get(url, ANDROID_HINT);
  if (res.status === 404) return null;
  if (res.status !== 200) fail(`${url} answered ${res.status}, not 200 or 404; ${ANDROID_HINT}`);
  return offeredAndroid(await res.text(), url);
}

/** @param {string} releases */
async function heldAndroid(releases, fix = null) {
  const info = join(releases, APK_INFO);
  const file = join(releases, APK);
  if (!(await exists(info))) {
    if (await exists(file)) fail(`${file} has no ${APK_INFO} beside it: run node scripts/release.mjs android <major.minor.patch> again in this checkout, or remove it`);
    return null;
  }
  const held = offeredAndroid(await readFile(info, "utf8"), info);
  const again = fix ?? `run node scripts/release.mjs android ${held.version} again in this checkout`;
  if (!(await exists(file))) fail(`${file} is missing, but ${info} offers it: ${again}`);
  const apk = await readFile(file);
  if (apk.length !== held.size || sha256(apk) !== held.sha256) {
    fail(`${file} is ${apk.length} bytes with SHA-256 ${sha256(apk)}, but ${info} names ${held.size} bytes with ${held.sha256}: ${again}`);
  }
  return held;
}

/** @param {string} root @param {string} releases @param {string} version @returns {Promise<{ version: string, text: string }>} */
async function desktopBefore(root, releases, version) {
  const withdrawn = await withdrawnVersions(releases);
  const before = (await heldVersions(releases)).filter((v) => compareVersions(v, version) < 0 && !withdrawn.includes(v)).sort(compareVersions).at(-1);
  if (before === undefined) fail(`${releases} keeps no version before ${version}: there is nothing to go back to; publish a version above it`);
  const file = join(releases, before, "latest.json");
  if (!(await exists(file))) fail(`${file} is missing, and with it the signatures of ${before}: there is no way back to it; publish a version above ${version}`);
  const text = await readFile(file, "utf8");
  const latest = offered(text, file);
  if (latest.version !== before) fail(`${file} offers ${latest.version}, not ${before}`);
  const files = releaseFiles(file, latest.platforms).filter((rel) => rel.startsWith(`${before}/`));
  const present = await Promise.all(files.map((rel) => exists(join(releases, rel))));
  const absent = files.find((_, i) => !present[i]);
  if (absent !== undefined) fail(`${join(releases, absent)} is missing: there is no way back to ${before}; publish a version above ${version}`);
  const pubkey = await pubkeyOf(root);
  const names = Object.keys(latest.platforms);
  const lacking = ["darwin-aarch64", "linux-x86_64-deb"].filter((name) => !names.includes(name));
  if (lacking.length > 0) fail(`${file} lacks ${lacking.join(", ")}`);
  for (const [name, entry] of Object.entries(latest.platforms)) await checkPlatform(releases, file, before, name, entry, pubkey, `publish a version above ${version}`);
  return { version: before, text };
}

/** @param {string} root @param {string} releases @param {string} version */
async function androidBefore(root, releases, version) {
  const last = join(releases, LAST_ANDROID);
  const above = `publish a version above ${version}`;
  if (!(await exists(join(last, APK_INFO)))) fail(`${join(last, APK_INFO)} is missing: no Android version before ${version} is kept, so there is nothing to go back to; ${above}`);
  const held = await heldAndroid(last, above);
  if (held === null || compareVersions(held.version, version) >= 0) fail(`${join(last, APK_INFO)} offers no version below ${version}; ${above}`);
  if ((await withdrawnVersions(releases)).includes(held.version)) fail(`${join(last, APK_INFO)} offers ${held.version}, which was withdrawn; ${above}`);
  checkApkSignature(join(last, APK), await readFile(join(last, APK)), await pinnedCertificate(root));
  return held;
}

/** @param {string} root @param {string} version */
async function withdraw(root, version) {
  const releases = join(root, RELEASES);
  const list = join(releases, "latest.json");
  const info = join(releases, APK_INFO);
  const desktopOffer = (await exists(list)) ? offered(await readFile(list, "utf8"), list).version : null;
  const androidOffer = (await exists(info)) ? offeredAndroid(await readFile(info, "utf8"), info).version : null;
  if (desktopOffer !== version && androidOffer !== version) {
    fail(`no list in ${releases} offers ${version}: ${list} offers ${desktopOffer ?? "nothing"}, ${info} offers ${androidOffer ?? "nothing"}`);
  }
  const desktop = desktopOffer === version ? await desktopBefore(root, releases, version) : null;
  const phone = androidOffer === version ? await androidBefore(root, releases, version) : null;

  const withdrawn = await withdrawnVersions(releases);
  await put(join(releases, WITHDRAWN), `${JSON.stringify({ versions: [...new Set([...withdrawn, version])].sort(compareVersions) }, null, 2)}\n`);
  if (desktop !== null) {
    await put(join(releases, FIRST_INSTALL), await readFile(join(releases, desktop.version, `WebBoard_${desktop.version}_amd64.deb`)));
    await put(list, desktop.text);
  }
  if (phone !== null) {
    const last = join(releases, LAST_ANDROID);
    await put(join(releases, APK), await readFile(join(last, APK)));
    await put(info, await readFile(join(last, APK_INFO)));
  }

  process.stdout.write(`release: ${version} is withdrawn in this checkout and cannot be published again\n`);
  process.stdout.write(`  ${list} ${desktop === null ? `still offers ${desktopOffer ?? "nothing"}` : `offers ${desktop.version} again`}\n`);
  process.stdout.write(`  ${info} ${phone === null ? `still offers ${androidOffer ?? "nothing"}` : `offers ${androidName(phone)} again`}\n`);
  process.stdout.write(`  nobody sees this before a deploy, and an app that already has ${version} keeps it: only a version above it reaches that app\n`);
}

/** @param {string} releases @param {{ version: string, versionCode: number, sha256: string } | null} held @param {string} url @param {string[]} withdrawn */
async function checkLiveAndroid(releases, held, url, withdrawn) {
  const live = await liveAndroid(url);
  const info = join(releases, APK_INFO);
  const take = `deploy from the checkout that holds it, or first put ${APK} and ${APK_INFO} from ${BASE_URL}/ into ${releases}`;
  if (held === null) {
    if (live !== null) fail(`${url} offers ${androidName(live)}, but ${info} is missing: a deploy from this checkout would take the Android download offline; ${take}`);
    return;
  }
  const gone = live !== null && withdrawn.includes(live.version);
  if (live !== null && live.versionCode > held.versionCode && !gone) {
    fail(`${info} offers ${androidName(held)}, but ${url} offers ${androidName(live)}: a deploy from this checkout would put the older app in its place; ${take}`);
  }
  if (live !== null && live.versionCode === held.versionCode && live.sha256 !== held.sha256) {
    fail(`${info} and ${url} both offer ${androidName(held)}, but not the same file: raise webboard.build in ${GRADLE} to publish another build, or ${take}`);
  }
  const beside = live === null ? `the first at ${url}` : live.versionCode === held.versionCode ? `the same as ${url}` : `in place of ${androidName(live)}${gone ? ", withdrawn here," : ""} at ${url}`;
  process.stdout.write(`release: ${info} offers ${androidName(held)}, ${beside}\n`);
}

/** @param {string} file @param {unknown} platforms */
function releaseFiles(file, platforms) {
  if (typeof platforms !== "object" || platforms === null || Array.isArray(platforms) || Object.keys(platforms).length === 0) fail(`${file} names no platform`);
  const files = Object.entries(platforms).map(([name, p]) => {
    const url = p?.url;
    if (typeof url !== "string" || !url.startsWith(`${BASE_URL}/`)) fail(`${file} gives platform ${name} the url ${JSON.stringify(url) ?? "none"}, not one under ${BASE_URL}/`);
    return url.slice(BASE_URL.length + 1);
  });
  return ["latest.json", ...files, FIRST_INSTALL];
}

/** @param {string} releases @param {string} file @param {string} version @param {string} name @param {{ url: string, signature?: unknown }} entry @param {Pubkey} pubkey */
async function checkPlatform(releases, file, version, name, entry, pubkey, again = `run node scripts/release.mjs manifest ${version} --notes "<text>" again in this checkout`) {
  const artifact = ARTIFACTS.get(name);
  if (artifact === undefined) fail(`${file} names the platform ${name}, which is none of ${[...ARTIFACTS.keys()].join(", ")}: ${again}`);
  const wanted = `${BASE_URL}/${version}/${artifact(version)}`;
  if (entry.url !== wanted) fail(`${file} gives platform ${name} the url ${entry.url}, not ${wanted}: ${again}`);
  const what = `the ${name} signature in ${file}`;
  if (typeof entry.signature !== "string" || entry.signature === "") fail(`${what} is missing: ${again}`);
  await checkSignature(entry.signature, what, join(releases, entry.url.slice(BASE_URL.length + 1)), pubkey, again);
}

/** @param {string} releases @param {string} version */
async function checkFirstInstall(releases, version) {
  const first = join(releases, FIRST_INSTALL);
  const versioned = join(releases, version, `WebBoard_${version}_amd64.deb`);
  if (!(await exists(versioned))) fail(`${versioned} is missing, so ${first} cannot be compared with it: run node scripts/release.mjs manifest ${version} --notes "<text>" again in this checkout`);
  if (!(await readFile(first)).equals(await readFile(versioned))) {
    fail(`${first} is not the same file as ${versioned}: run node scripts/release.mjs manifest ${version} --notes "<text>" again in this checkout`);
  }
}

/** @param {string} root @param {string | null} version */
async function heldRelease(root, version) {
  const releases = join(root, RELEASES);
  const file = join(releases, "latest.json");
  if (!(await exists(file))) {
    fail(`${file} is missing: this checkout holds no release, and a deploy from it would take the release files off ${BASE_URL}/. Deploy from the checkout where node scripts/release.mjs manifest wrote the release that is live${version === null ? "" : ` or ${version}`}.`);
  }
  const latest = offered(await readFile(file, "utf8"), file);
  const files = releaseFiles(file, latest.platforms);
  const present = await Promise.all(files.map((rel) => exists(join(releases, rel))));
  const absent = files.filter((_, i) => !present[i]);
  if (absent.length > 0) {
    fail(`${join(releases, absent[0])} is missing: the release in ${releases} is incomplete; run node scripts/release.mjs manifest ${latest.version} --notes "<text>" again in this checkout`);
  }
  const pubkey = await pubkeyOf(root);
  for (const [name, entry] of Object.entries(latest.platforms)) await checkPlatform(releases, file, latest.version, name, entry, pubkey);
  await checkFirstInstall(releases, latest.version);
  const apk = await heldAndroid(releases);
  const withdrawn = await withdrawnVersions(releases);
  const offers = [latest.version, ...(apk === null ? [] : [apk.version])].find((v) => withdrawn.includes(v));
  if (offers !== undefined) fail(`${releases} offers ${offers}, which was withdrawn: run node scripts/release.mjs withdraw ${offers} again, or publish a version above it`);
  return { releases, file, latest, files, apk, withdrawn };
}

/** @param {string} url */
async function download(url) {
  const res = await get(url, VERIFY_HINT, 300_000);
  if (res.status !== 200) return { status: res.status, bytes: Buffer.alloc(0) };
  const bytes = await res.arrayBuffer().catch((e) => fail(`could not read ${url} to its end: ${reason(e)}; ${VERIFY_HINT}`));
  return { status: 200, bytes: Buffer.from(bytes) };
}

/** @param {string} root @param {string} liveUrl */
async function verifyLive(root, liveUrl) {
  const { releases, file, latest, apk } = await heldRelease(root, null);
  const at = (rel) => new URL(rel, liveUrl).href;
  const live = await download(liveUrl);
  if (live.status !== 200) fail(`${liveUrl} answered ${live.status}, not 200; ${VERIFY_HINT}`);
  const offer = offered(live.bytes.toString("utf8"), liveUrl);
  if (offer.version !== latest.version) fail(`${liveUrl} offers ${offer.version}, but ${file} offers ${latest.version}: the live files are not this checkout's; run verify-live in the checkout that was deployed`);
  const android = await download(at(APK_INFO));
  if (android.status !== 200 && android.status !== 404) fail(`${at(APK_INFO)} answered ${android.status}, not 200 or 404; ${VERIFY_HINT}`);
  if (android.status === 404 && apk !== null) fail(`${at(APK_INFO)} answered 404, but ${join(releases, APK_INFO)} offers ${androidName(apk)}: the deploy did not carry the Android download`);
  if (android.status === 200) {
    const there = offeredAndroid(android.bytes.toString("utf8"), at(APK_INFO));
    if (apk === null) fail(`${at(APK_INFO)} offers ${androidName(there)}, but ${join(releases, APK_INFO)} is missing: run verify-live in the checkout that was deployed`);
  }
  const named = [...new Set([...releaseFiles(liveUrl, offer.platforms), ...(apk === null ? [] : [APK_INFO, APK])])];
  const compared = [];
  for (const rel of named) {
    const there = rel === "latest.json" ? live : rel === APK_INFO ? android : await download(at(rel));
    const local = join(releases, rel);
    if (there.status !== 200) compared.push({ rel, wrong: `${at(rel)} answered ${there.status}, not 200` });
    else if (!(await exists(local))) compared.push({ rel, wrong: `${at(rel)} is online, but ${local} is missing` });
    else {
      const here = await readFile(local);
      const said = `${there.bytes.length} bytes, SHA-256 ${sha256(there.bytes)}`;
      compared.push(here.equals(there.bytes) ? { rel, wrong: null, said } : { rel, wrong: `${at(rel)} is not the same file as ${local}: ${said} online, ${here.length} bytes, SHA-256 ${sha256(here)} here` });
    }
  }
  const wrong = compared.flatMap((c) => (c.wrong === null ? [] : [c.wrong]));
  if (wrong.length > 0) fail(`${wrong.length} of ${compared.length} published files are not this checkout's:\n${wrong.map((w) => `  ${w}`).join("\n")}`);
  process.stdout.write(`release: ${liveUrl} offers ${latest.version}, and all ${compared.length} published files are the ones in ${releases}\n`);
  compared.forEach((c) => process.stdout.write(`  /releases/${c.rel}  ${c.said}\n`));
}

/** @param {string} root @param {string | null} version @param {string} liveUrl */
async function check(root, version, liveUrl) {
  const { releases, file, latest, files, apk, withdrawn } = await heldRelease(root, version);
  if (version !== null) {
    if (withdrawn.includes(version)) fail(`${version} was withdrawn: ${file} offers ${latest.version}; publish a version above ${version}`);
    if (latest.version !== version) {
      fail(`${file} offers ${latest.version}, not ${version}, the version being published: run node scripts/release.mjs manifest ${version} --notes "<text>" in this checkout first`);
    }
    process.stdout.write(`release: ${file} offers ${version}, the version being published\n`);
  } else {
    const live = await liveVersion(liveUrl);
    const gone = withdrawn.includes(live);
    if (live !== latest.version && !gone) {
      fail(`${file} offers ${latest.version}, but ${liveUrl} offers ${live}: a deploy from this checkout would put ${latest.version} in place of the live release. Deploy from the checkout that holds ${live}; to publish ${latest.version}, run node scripts/release.mjs check ${latest.version} instead.`);
    }
    process.stdout.write(`release: ${file} offers ${latest.version}, ${gone ? `in place of ${live}, withdrawn here, at` : "the same as"} ${liveUrl}\n`);
  }
  await checkLiveAndroid(releases, apk, new URL(APK_INFO, liveUrl).href, withdrawn);
  [...files, ...(apk === null ? [] : [APK, APK_INFO])].forEach((rel) => process.stdout.write(`  /releases/${rel}\n`));
}

/** @param {string} root */
async function tarball(root) {
  if (process.platform !== "darwin") fail("tarball runs on the Mac: it packs the macOS build with bsdtar");
  const version = repoVersion(root);
  const macDir = join(root, MAC_DIR);
  const app = join(macDir, APP);
  if (!(await exists(app))) fail(`${app} is missing: touch src-tauri/src/lib.rs && CI=true npm run tauri build`);
  const plist = await readFile(join(app, "Contents", "Info.plist"), "utf8");
  const built = /<key>CFBundleShortVersionString<\/key>\s*<string>([^<]*)<\/string>/.exec(plist);
  if (built === null) fail(`${join(app, "Contents", "Info.plist")} carries no CFBundleShortVersionString`);
  if (built[1] !== version) fail(`${app} is version ${built[1]}, but the repo is ${version}: build again (touch src-tauri/src/lib.rs && CI=true npm run tauri build)`);
  const name = `WebBoard_${version}_aarch64.app.tar.gz`;
  const out = join(macDir, name);
  const stale = (await readdir(macDir)).filter((n) => n !== name && n.endsWith("_aarch64.app.tar.gz"));
  await Promise.all(stale.flatMap((n) => [rm(join(macDir, n)), rm(join(macDir, `${n}.sig`), { force: true })]));
  await rm(`${out}.sig`, { force: true });
  const r = spawnSync("/usr/bin/tar", ["--no-mac-metadata", "-czf", out, "-C", macDir, APP], {
    encoding: "utf8",
    env: { ...process.env, COPYFILE_DISABLE: "1" },
  });
  if (r.error !== undefined) throw r.error;
  if (r.status !== 0) fail(`tar could not pack ${app}: ${r.stderr.trim()}`);
  await checkTarball(out);
  await underLimit(out);
  process.stdout.write(`release: ${out} (${(await stat(out)).size} bytes)\n`);
  process.stdout.write(`  next: ${SIGN(out).replace(/^run /, "")}\n`);
}

async function main() {
  try {
    const opts = parse(process.argv.slice(2));
    const root = opts.root ?? fileURLToPath(new URL("..", import.meta.url));
    if (opts.command === "manifest") await manifest(root, opts.version ?? "", opts.notes ?? "", opts.acceptDepends);
    else if (opts.command === "android") await android(root, opts.version ?? "");
    else if (opts.command === "withdraw") await withdraw(root, opts.version ?? "");
    else if (opts.command === "check") await check(root, opts.version, opts.live ?? LIVE);
    else if (opts.command === "verify-live") await verifyLive(root, opts.live ?? LIVE);
    else await tarball(root);
  } catch (e) {
    if (!(e instanceof ReleaseError)) throw e;
    process.stderr.write(`release: ${e.message}\n`);
    process.exit(1);
  }
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
