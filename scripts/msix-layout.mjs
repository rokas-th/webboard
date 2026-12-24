import { copyFile, mkdir, open, readFile, readdir, stat, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const TEMPLATE = "packaging/msix/AppxManifest.xml";
const ASSETS = "packaging/msix/Assets";
const CONFIG = "src-tauri/tauri.conf.json";
const PLACEHOLDERS = ["IdentityName", "Publisher", "PublisherDisplayName", "Version"];
const LARGEST_PART = 65535;

/** @param {string} version */
export function msixVersion(version) {
  if (typeof version !== "string" || !/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/.test(version)) {
    throw new Error(`the version must be x.y.z, got ${JSON.stringify(version)}`);
  }
  const parts = version.split(".").map(Number);
  if (parts.some((part) => part > LARGEST_PART)) throw new Error(`every part of the version must be at most ${LARGEST_PART}, got ${version}`);
  if (parts[0] === 0) throw new Error(`the Microsoft Store refuses a version that starts with 0, got ${version}`);
  return `${version}.0`;
}

/** @param {string} text */
const escapeXml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&apos;");

/** @param {Record<string, string>} values */
function checkIdentity(values) {
  for (const key of ["IdentityName", "Publisher", "PublisherDisplayName"]) {
    const value = values[key];
    if (typeof value !== "string" || value.trim() === "") throw new Error(`${key} is empty`);
    if (value !== value.trim()) throw new Error(`${key} starts or ends with a space: ${JSON.stringify(value)}`);
    if (/[\u0000-\u001f\u007f]/.test(value)) throw new Error(`${key} holds a control character: ${JSON.stringify(value)}`);
  }
  if (!/^[A-Za-z0-9.-]{3,50}$/.test(values.IdentityName)) {
    throw new Error(`IdentityName must be 3 to 50 letters, digits, dots or dashes, got ${JSON.stringify(values.IdentityName)}`);
  }
  if (!/^[A-Za-z0-9.]+=./.test(values.Publisher)) {
    throw new Error(`Publisher must be a distinguished name such as CN=..., got ${JSON.stringify(values.Publisher)}`);
  }
}

/**
 * @param {string} template
 * @param {{IdentityName: string, Publisher: string, PublisherDisplayName: string, Version: string}} values
 */
export function fillManifest(template, values) {
  checkIdentity(values);
  const filled = { ...values, Version: msixVersion(values.Version) };
  const found = [...template.matchAll(/\{\{([^{}]*)\}\}/g)].map((match) => match[1]);
  const unknown = found.filter((name) => !PLACEHOLDERS.includes(name));
  if (unknown.length > 0) throw new Error(`the manifest template has unknown placeholders: ${unknown.join(", ")}`);
  const missing = PLACEHOLDERS.filter((name) => !found.includes(name));
  if (missing.length > 0) throw new Error(`the manifest template lacks the placeholders: ${missing.join(", ")}`);
  if (/\{\{|\}\}/.test(template.replace(/\{\{[^{}]*\}\}/g, ""))) throw new Error("the manifest template has a broken placeholder");
  return template.replace(/\{\{([^{}]*)\}\}/g, (_, name) => escapeXml(filled[name]));
}

/** @param {string} manifest */
export function filesNamedIn(manifest) {
  const names = [
    ...[...manifest.matchAll(/\b(?:Executable|Square\w+Logo|Wide\w+Logo)="([^"]*)"/g)].map((match) => match[1]),
    ...[...manifest.matchAll(/<Logo>([^<]*)<\/Logo>/g)].map((match) => match[1]),
  ];
  return [...new Set(names.map((name) => name.replaceAll("\\", "/")))];
}

/** @param {string} path */
async function checkExe(path) {
  const file = await open(path, "r");
  try {
    const { bytesRead, buffer } = await file.read(Buffer.alloc(2), 0, 2, 0);
    if (bytesRead !== 2 || buffer.toString("latin1") !== "MZ") throw new Error(`${path} is not a Windows program`);
  } finally {
    await file.close();
  }
}

/** @param {string} dir */
async function makeEmpty(dir) {
  await mkdir(dir, { recursive: true });
  const held = await readdir(dir);
  if (held.length > 0) throw new Error(`${dir} is not empty: ${held.join(", ")}`);
}

/** @param {{root?: string, exe: string, out: string, identityName: string, publisher: string, publisherDisplayName: string}} options */
export async function layOut({ root = ROOT, exe, out, identityName, publisher, publisherDisplayName }) {
  const { version } = JSON.parse(await readFile(join(root, CONFIG), "utf8"));
  const manifest = fillManifest(await readFile(join(root, TEMPLATE), "utf8"), {
    IdentityName: identityName,
    Publisher: publisher,
    PublisherDisplayName: publisherDisplayName,
    Version: version,
  });
  await checkExe(exe);
  const assets = (await readdir(join(root, ASSETS))).sort();
  const strays = assets.filter((name) => !name.endsWith(".png"));
  if (strays.length > 0) throw new Error(`${ASSETS} holds files that are not pictures: ${strays.join(", ")}`);
  const files = ["AppxManifest.xml", "webboard.exe", ...assets.map((name) => `Assets/${name}`)];
  const absent = filesNamedIn(manifest).filter((name) => !files.includes(name));
  if (absent.length > 0) throw new Error(`the manifest names files the package would not hold: ${absent.join(", ")}`);
  await makeEmpty(out);
  await mkdir(join(out, "Assets"));
  await writeFile(join(out, "AppxManifest.xml"), manifest);
  await copyFile(exe, join(out, "webboard.exe"));
  for (const name of assets) await copyFile(join(root, ASSETS, name), join(out, "Assets", name));
  return Promise.all(files.map(async (path) => ({ path, size: (await stat(join(out, path))).size })));
}

async function main() {
  const { values } = parseArgs({
    options: {
      exe: { type: "string" },
      out: { type: "string" },
      "identity-name": { type: "string" },
      publisher: { type: "string" },
      "publisher-display-name": { type: "string" },
    },
  });
  for (const name of ["exe", "out", "identity-name", "publisher", "publisher-display-name"]) {
    if (values[name] === undefined || values[name] === "") throw new Error(`--${name} is missing or empty`);
  }
  const packed = await layOut({
    exe: resolve(values.exe),
    out: resolve(values.out),
    identityName: values["identity-name"],
    publisher: values.publisher,
    publisherDisplayName: values["publisher-display-name"],
  });
  for (const { path, size } of packed) console.log(`${String(size).padStart(10)}  ${path}`);
  console.log(`msix-layout: ${packed.length} files in ${resolve(values.out)}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(`msix-layout: ${error.message}`);
    process.exitCode = 1;
  });
}
