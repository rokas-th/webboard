import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { filesNamedIn, fillManifest, layOut, msixVersion } from "./msix-layout.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts/msix-layout.mjs");
const IDENTITY = { identityName: "WebBoard.LocalTest", publisher: "CN=WebBoard Local Test", publisherDisplayName: "WebBoard Local Test" };
const VALUES = { IdentityName: IDENTITY.identityName, Publisher: IDENTITY.publisher, PublisherDisplayName: IDENTITY.publisherDisplayName, Version: "1.2.3" };
const ALL = "{{IdentityName}} {{Publisher}} {{PublisherDisplayName}} {{Version}}";

let dir;
let exe;
let template;

before(async () => {
  dir = await mkdtemp(join(tmpdir(), "msix-layout-"));
  exe = join(dir, "built.exe");
  await writeFile(exe, "MZ and the rest");
  template = await readFile(join(ROOT, "packaging/msix/AppxManifest.xml"), "utf8");
});

after(() => rm(dir, { recursive: true }));

test("a version of three parts gets the fourth part the Store reserves", () => {
  assert.equal(msixVersion("1.0.0"), "1.0.0.0");
  assert.equal(msixVersion("12.34.65535"), "12.34.65535.0");
});

test("any other version is refused", () => {
  for (const version of ["1.0", "1.0.0.0", "1.0.0-beta.1", "v1.0.0", "01.0.0", " 1.0.0", "", undefined]) {
    assert.throws(() => msixVersion(version), /the version must be x\.y\.z/, String(version));
  }
  assert.throws(() => msixVersion("1.65536.0"), /at most 65535/);
  assert.throws(() => msixVersion("0.9.0"), /starts with 0/);
});

test("the template takes the four values, escaped for XML", () => {
  assert.equal(
    fillManifest(ALL, { ...VALUES, Publisher: 'CN="A & B", O=<C>', PublisherDisplayName: "It's $& mine" }),
    "WebBoard.LocalTest CN=&quot;A &amp; B&quot;, O=&lt;C&gt; It&apos;s $&amp; mine 1.2.3.0",
  );
});

test("an unknown, missing or broken placeholder is refused", () => {
  assert.throws(() => fillManifest(`${ALL} {{Colour}}`, VALUES), /unknown placeholders: Colour/);
  assert.throws(() => fillManifest(`${ALL} {{ Version }}`, VALUES), /unknown placeholders:  Version /);
  assert.throws(() => fillManifest(ALL.replace("{{Publisher}}", ""), VALUES), /lacks the placeholders: Publisher$/);
  assert.throws(() => fillManifest(`${ALL} {{Version`, VALUES), /broken placeholder/);
});

test("an empty or malformed identity value is refused", () => {
  for (const key of ["IdentityName", "Publisher", "PublisherDisplayName"]) {
    for (const value of ["", "  ", undefined]) assert.throws(() => fillManifest(ALL, { ...VALUES, [key]: value }), new RegExp(`^Error: ${key} is empty`));
    assert.throws(() => fillManifest(ALL, { ...VALUES, [key]: `${VALUES[key]} ` }), /starts or ends with a space/);
    assert.throws(() => fillManifest(ALL, { ...VALUES, [key]: `${VALUES[key]}\nx` }), /control character/);
  }
  assert.throws(() => fillManifest(ALL, { ...VALUES, IdentityName: "Web Board" }), /IdentityName must be/);
  assert.throws(() => fillManifest(ALL, { ...VALUES, Publisher: "WebBoard" }), /Publisher must be a distinguished name/);
});

test("the repository's manifest is a full trust app for Windows 11 with the network and nothing else", () => {
  const manifest = fillManifest(template, VALUES);
  assert.match(manifest, /<Identity Name="WebBoard\.LocalTest" Publisher="CN=WebBoard Local Test" Version="1\.2\.3\.0" ProcessorArchitecture="x64" \/>/);
  assert.match(manifest, /<TargetDeviceFamily Name="Windows\.Desktop" MinVersion="10\.0\.22000\.0" /);
  assert.match(manifest, /EntryPoint="Windows\.FullTrustApplication"/);
  assert.deepEqual([...manifest.matchAll(/Capability Name="([^"]*)"/g)].map((match) => match[1]), ["internetClient", "runFullTrust"]);
  assert.deepEqual(filesNamedIn(manifest).sort(), ["Assets/Square150x150Logo.png", "Assets/Square44x44Logo.png", "Assets/StoreLogo.png", "webboard.exe"]);
});

test("the manifest describes the app with the words of the direct build", async () => {
  const { productName, bundle } = JSON.parse(await readFile(join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
  assert.match(template, new RegExp(`<DisplayName>${productName}</DisplayName>`));
  assert.match(template, new RegExp(`<Description>${bundle.shortDescription}</Description>`));
});

test("the layout holds the program, the manifest and every picture, and says so", async () => {
  const out = join(dir, "layout");
  const packed = await layOut({ exe, out, ...IDENTITY });
  const assets = await readdir(join(ROOT, "packaging/msix/Assets"));
  assert.ok(assets.length > 50, `only ${assets.length} pictures`);
  const found = (await readdir(out, { recursive: true, withFileTypes: true })).filter((entry) => entry.isFile());
  assert.equal(found.length, assets.length + 2);
  assert.deepEqual(packed.map((file) => file.path).sort(), ["AppxManifest.xml", "webboard.exe", ...assets.map((name) => `Assets/${name}`)].sort());
  assert.deepEqual(await readFile(join(out, "webboard.exe")), await readFile(exe));
  const { version } = JSON.parse(await readFile(join(ROOT, "src-tauri/tauri.conf.json"), "utf8"));
  assert.match(await readFile(join(out, "AppxManifest.xml"), "utf8"), new RegExp(` Version="${version.replaceAll(".", "\\.")}\\.0" `));
  await assert.rejects(layOut({ exe, out, ...IDENTITY }), /is not empty/);
});

test("a program that is missing or not a Windows one stops the layout before it writes", async () => {
  const other = join(dir, "other");
  await writeFile(other, "\u007fELF");
  const out = join(dir, "never");
  await assert.rejects(layOut({ exe: other, out, ...IDENTITY }), /is not a Windows program/);
  await assert.rejects(layOut({ exe: join(dir, "absent.exe"), out, ...IDENTITY }), /ENOENT/);
  await assert.rejects(readdir(out), /ENOENT/);
});

test("a manifest that names a picture the folder lacks is refused", async () => {
  const root = join(dir, "root");
  await mkdir(join(root, "packaging/msix/Assets"), { recursive: true });
  await mkdir(join(root, "src-tauri"));
  await writeFile(join(root, "src-tauri/tauri.conf.json"), JSON.stringify({ version: "1.0.0" }));
  await writeFile(join(root, "packaging/msix/AppxManifest.xml"), template);
  await writeFile(join(root, "packaging/msix/Assets/StoreLogo.png"), "png");
  await assert.rejects(layOut({ root, exe, out: join(dir, "short"), ...IDENTITY }), /would not hold: Assets\/Square150x150Logo\.png, Assets\/Square44x44Logo\.png/);
});

test("the command needs every argument, lists the files and fails with a reason", () => {
  const args = ["--exe", exe, "--out", join(dir, "command"), "--identity-name", IDENTITY.identityName, "--publisher", IDENTITY.publisher];
  const short = spawnSync(process.execPath, [SCRIPT, ...args], { encoding: "utf8" });
  assert.equal(short.status, 1);
  assert.equal(short.stderr, "msix-layout: --publisher-display-name is missing or empty\n");
  const whole = spawnSync(process.execPath, [SCRIPT, ...args, "--publisher-display-name", IDENTITY.publisherDisplayName], { encoding: "utf8" });
  assert.equal(whole.status, 0, whole.stderr);
  assert.match(whole.stdout, / {2}webboard\.exe\n/);
  assert.match(whole.stdout, /msix-layout: \d+ files in /);
});
