import { test } from "node:test";
import assert from "node:assert/strict";
import { cp, mkdir, mkdtemp, readdir, readFile, rename, rm, symlink, truncate, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { execFile, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { createHash, generateKeyPairSync, sign as signWith, X509Certificate } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { crc32, deflateRawSync, gzipSync } from "node:zlib";

import { commitIn, unpackInstaller } from "./built-from.mjs";
import { apkSigners, tarEntries, tarNames } from "./release.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const TOOL = join(REPO, "scripts", "release.mjs");
const TAURI = join(REPO, "node_modules", ".bin", "tauri");
const CURRENT = JSON.parse(await readFile(join(REPO, "package.json"), "utf8")).version;
const [MAJOR, MINOR, PATCH] = CURRENT.split(".").map(Number);
const NEXT = `${MAJOR}.${MINOR}.${PATCH + 1}`;
const PASSWORD = "release-test-password";
const MAC = join("target", "release", "bundle", "macos");
const DEB = join("target", "release", "bundle", "deb");
const NSIS = join("target", "release", "bundle", "nsis");
const RELEASES = join("server", "public", "releases");
const ANDROID = join("src-tauri", "gen", "android");
const APKS = join(ANDROID, "app", "build", "outputs", "apk", "universal", "release");
const APK_NAME = "app-universal-release.apk";
const ABIS = /^abiList=(.*)$/m.exec(await readFile(join(REPO, ANDROID, "gradle.properties"), "utf8"))[1].split(",");
const VERSION_CODE = (MAJOR * 1_000_000 + MINOR * 1000 + PATCH) * 100 + 1;
const TARBALL = `WebBoard_${CURRENT}_aarch64.app.tar.gz`;
const DEB_NAME = `WebBoard_${CURRENT}_amd64.deb`;
const SETUP_NAME = `WebBoard_${CURRENT}_x64-setup.exe`;
const COMMIT = "0123456789ab";
const OTHER_COMMIT = "ba9876543210";
const program = (commit = COMMIT) => (commit === null ? "program" : `program webboard-commit=${commit}; end`);
const RFC3339_UTC = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

const VERSION_FILES = [
  "package.json",
  "package-lock.json",
  "Cargo.lock",
  "src-tauri/tauri.conf.json",
  "src-tauri/Cargo.toml",
  "crates/webboard-core/Cargo.toml",
  "server/package.json",
  "server/package-lock.json",
  "src-tauri/gen/apple/project.yml",
  "src-tauri/gen/apple/webboard_iOS/Info.plist",
];

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: "utf8", ...opts });
  if (r.error !== undefined) throw r.error;
  return r;
}

function must(cmd, args, opts = {}) {
  const r = run(cmd, args, opts);
  assert.equal(r.status, 0, `${cmd} ${args.join(" ")} failed: ${r.stderr}`);
  return r;
}

const SCRATCH = await mkdtemp(join(tmpdir(), "webboard-release-keys-"));

async function keypair(name) {
  const path = join(SCRATCH, name);
  must(TAURI, ["signer", "generate", "--ci", "-p", PASSWORD, "-w", path], { input: "" });
  return { path, pub: (await readFile(`${path}.pub`, "utf8")).trim() };
}

const KEY = await keypair("k");
const OTHER = await keypair("other");

test.after(async () => {
  await rm(SCRATCH, { recursive: true, force: true });
});

function sign(key, file) {
  must(TAURI, ["signer", "sign", "-f", key.path, "-p", PASSWORD, file], { input: "" });
}

function release(root, ...args) {
  return run(process.execPath, [TOOL, ...args, "--root", root]);
}

async function appTree(dir, version, commit) {
  await mkdir(join(dir, "WebBoard.app", "Contents", "MacOS"), { recursive: true });
  await writeFile(
    join(dir, "WebBoard.app", "Contents", "Info.plist"),
    `<?xml version="1.0" encoding="UTF-8"?>\n<plist version="1.0">\n<dict>\n\t<key>CFBundleShortVersionString</key>\n\t<string>${version}</string>\n</dict>\n</plist>\n`,
  );
  await writeFile(join(dir, "WebBoard.app", "Contents", "MacOS", "webboard"), program(commit));
}

function arOf(members) {
  const parts = members.map(([name, data]) => {
    const head = `${name.padEnd(16)}${"0".padEnd(12)}${"0".padEnd(6)}${"0".padEnd(6)}${"100644".padEnd(8)}${`${data.length}`.padEnd(10)}\`\n`;
    return Buffer.concat([Buffer.from(head), data, Buffer.alloc(data.length % 2, "\n")]);
  });
  return Buffer.concat([Buffer.from("!<arch>\n"), ...parts]);
}

const tarFile = (name, text) => archive(header({ name, size: text.length, magic: USTAR_MAGIC }), body(text));

function debOf(o = {}) {
  const control = `Package: web-board\nVersion: ${o.version ?? CURRENT}\n${o.depends === null ? "" : `Depends: ${o.depends ?? "libwebkit2gtk-4.1-0, libgtk-3-0"}\n`}Description: Project timeline planner\n`;
  return arOf([
    ["debian-binary", Buffer.from("2.0\n")],
    ["control.tar.gz", tarFile("control", control)],
    ["data.tar.gz", tarFile("usr/bin/webboard", program(o.commit))],
  ]);
}

function lzmaOf(data) {
  let range = 0xffffffff;
  let total = 0n;
  let scale = 0;
  const normalize = () => {
    while (range < 0x1000000) {
      range = (range << 8) >>> 0;
      total <<= 8n;
      scale += 1;
    }
  };
  const tables = new Map();
  const bit = (name, i, value) => {
    const key = `${name}${i}`;
    const p = tables.get(key) ?? 1024;
    const bound = (range >>> 11) * p;
    if (value === 0) {
      range = bound;
      tables.set(key, p + ((2048 - p) >>> 5));
    } else {
      total += BigInt(bound);
      range -= bound;
      tables.set(key, p - (p >>> 5));
    }
    normalize();
  };
  const tree = (name, value, bits) => {
    let m = 1;
    for (let i = bits - 1; i >= 0; i -= 1) {
      const b = (value >> i) & 1;
      bit(name, m, b);
      m = (m << 1) | b;
    }
  };
  let previous = 0;
  data.forEach((byte, i) => {
    bit("match", i & 3, 0);
    tree(`literal${previous >> 5}-`, byte, 8);
    previous = byte;
  });
  const posState = data.length & 3;
  bit("match", posState, 1);
  bit("rep", 0, 0);
  bit("choice", 0, 0);
  tree(`low${posState}-`, 0, 3);
  tree("slot0-", 63, 6);
  for (let i = 0; i < 26; i += 1) {
    range >>>= 1;
    total += BigInt(range);
    normalize();
  }
  for (let i = 0, m = 1; i < 4; i += 1) {
    bit("align", m, 1);
    m = (m << 1) | 1;
  }
  const hex = total.toString(16).padStart((scale + 4) * 2, "0");
  return Buffer.concat([Buffer.from([0x5d, 0, 0, 0x80, 0, 0]), Buffer.from(hex, "hex"), Buffer.alloc(8)]);
}

function installerOf(files) {
  const head = Buffer.from("efbeadde4e756c6c736f6674496e73740000000000000000", "hex");
  return Buffer.concat([Buffer.from("MZ windows installer fixture".padEnd(512)), Buffer.alloc(4), head, lzmaOf(Buffer.from(files))]);
}

async function tarOf(out, dir, entries) {
  must("tar", ["-czf", out, "-C", dir, ...entries], { env: { ...process.env, COPYFILE_DISABLE: "1" } });
}

const ROOTS = [];

test.after(async () => {
  await Promise.all(ROOTS.map((r) => rm(r, { recursive: true, force: true })));
});

async function checkout() {
  const root = await mkdtemp(join(tmpdir(), "webboard-release-"));
  ROOTS.push(root);
  await Promise.all(
    VERSION_FILES.map(async (rel) => {
      await mkdir(join(root, dirname(rel)), { recursive: true });
      await cp(join(REPO, rel), join(root, rel));
    }),
  );
  return { root, releases: join(root, RELEASES) };
}

async function project(o = {}) {
  const { root, releases } = await checkout();
  const confPath = join(root, "src-tauri", "tauri.conf.json");
  const conf = JSON.parse(await readFile(confPath, "utf8"));
  conf.plugins.updater.pubkey = o.pubkey ?? KEY.pub;
  await writeFile(confPath, JSON.stringify(conf, null, 2));
  const mac = join(root, MAC);
  const deb = join(root, DEB);
  await mkdir(mac, { recursive: true });
  await mkdir(deb, { recursive: true });
  const stage = join(root, "stage");
  await appTree(stage, CURRENT, o.macCommit);
  const tarball = join(mac, o.tarballName ?? TARBALL);
  await tarOf(tarball, stage, ["WebBoard.app"]);
  const debFile = join(deb, o.debName ?? DEB_NAME);
  await writeFile(debFile, debOf({ commit: o.debCommit, depends: o.depends }));
  sign(KEY, tarball);
  sign(o.debKey ?? KEY, debFile);
  return { root, tarball, deb: debFile, releases };
}

const NOWHERE = "http://127.0.0.1:1/releases/latest.json";

const failsWith = (r, ...parts) => {
  assert.equal(r.status, 1, `expected exit 1, got ${r.status}: ${r.stdout}${r.stderr}`);
  parts.forEach((p) => assert.ok(r.stderr.includes(p), `stderr lacks ${JSON.stringify(p)}:\n${r.stderr}`));
};

test("manifest writes latest.json with exactly two platforms, copies both artifacts and the first-install .deb", async () => {
  const p = await project();
  const r = release(p.root, "manifest", CURRENT, "--notes", "Faster timeline.");
  assert.equal(r.status, 0, r.stderr);
  const latest = JSON.parse(await readFile(join(p.releases, "latest.json"), "utf8"));
  assert.deepEqual(Object.keys(latest), ["version", "notes", "pub_date", "platforms"]);
  assert.equal(latest.version, CURRENT);
  assert.equal(latest.notes, "Faster timeline.");
  assert.match(latest.pub_date, RFC3339_UTC);
  assert.ok(Math.abs(Date.parse(latest.pub_date) - Date.now()) < 60_000);
  assert.deepEqual(latest.platforms, {
    "darwin-aarch64": {
      signature: (await readFile(`${p.tarball}.sig`, "utf8")).trim(),
      url: `https://webboard.rokass.org/releases/${CURRENT}/${TARBALL}`,
    },
    "linux-x86_64-deb": {
      signature: (await readFile(`${p.deb}.sig`, "utf8")).trim(),
      url: `https://webboard.rokass.org/releases/${CURRENT}/${DEB_NAME}`,
    },
  });
  assert.deepEqual((await readdir(join(p.releases, CURRENT))).sort(), [DEB_NAME, TARBALL].sort());
  assert.deepEqual(await readFile(join(p.releases, CURRENT, TARBALL)), await readFile(p.tarball));
  assert.deepEqual(await readFile(join(p.releases, CURRENT, DEB_NAME)), await readFile(p.deb));
  assert.deepEqual(await readFile(join(p.releases, "WebBoard_amd64.deb")), await readFile(p.deb));
  assert.deepEqual((await readdir(p.releases)).sort(), [CURRENT, "WebBoard_amd64.deb", "latest.json"].sort());
});

async function withInstaller(p, o = {}) {
  const dir = join(p.root, NSIS);
  await mkdir(dir, { recursive: true });
  const setup = join(dir, o.name ?? SETUP_NAME);
  await writeFile(setup, installerOf(program(o.commit)));
  if (o.key !== null) sign(o.key ?? KEY, setup);
  return { ...p, setup };
}

test("manifest without a Windows installer says so and names no Windows platform", async () => {
  const p = await project();
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  assert.ok(r.stdout.includes(`windows-x86_64    not in this release: no installer in ${join(p.root, NSIS)}`), r.stdout);
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(p.releases, "latest.json"), "utf8")).platforms), ["darwin-aarch64", "linux-x86_64-deb"]);
});

test("manifest with a signed Windows installer adds windows-x86_64 and copies it, and check accepts the release", async () => {
  const p = await withInstaller(await project());
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  const { platforms } = JSON.parse(await readFile(join(p.releases, "latest.json"), "utf8"));
  assert.deepEqual(Object.keys(platforms), ["darwin-aarch64", "linux-x86_64-deb", "windows-x86_64"]);
  assert.deepEqual(platforms["windows-x86_64"], {
    signature: (await readFile(`${p.setup}.sig`, "utf8")).trim(),
    url: `https://webboard.rokass.org/releases/${CURRENT}/${SETUP_NAME}`,
  });
  assert.deepEqual((await readdir(join(p.releases, CURRENT))).sort(), [DEB_NAME, SETUP_NAME, TARBALL].sort());
  assert.deepEqual(await readFile(join(p.releases, CURRENT, SETUP_NAME)), await readFile(p.setup));
  const server = await live(404, "");
  try {
    const c = await releaseAsync(p.root, "check", CURRENT, "--live", server.url);
    assert.equal(c.status, 0, c.stderr);
    assert.ok(c.stdout.includes(`  /releases/${CURRENT}/${SETUP_NAME}\n`), c.stdout);
  } finally {
    await server.close();
  }
});

test("manifest refuses a Windows installer that is unsigned, signed with another key, of another version, too large, doubled or not x64", async () => {
  const refused = async (o, ...parts) => {
    const p = await withInstaller(await project(), o);
    failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), ...parts);
    assert.equal(await readdir(p.releases).catch((e) => e.code), "ENOENT");
  };
  await refused({ key: null }, `${SETUP_NAME}.sig is missing`, "run npx tauri signer sign -f ~/.tauri/webboard.key");
  await refused({ key: OTHER }, `${SETUP_NAME}.sig was signed with key`);
  await refused({ name: `WebBoard_${NEXT}_x64-setup.exe` }, `is version ${NEXT}, not ${CURRENT}`);
  await refused({ name: `WebBoard_${CURRENT}_arm64-setup.exe` }, "is not the x64 installer");
  const big = await withInstaller(await project());
  await truncate(big.setup, 25 * 1024 * 1024 + 1);
  failsWith(release(big.root, "manifest", CURRENT, "--notes", "n"), `${big.setup} is ${25 * 1024 * 1024 + 1} bytes, over the 25 MiB`);
  const two = await withInstaller(await project());
  await writeFile(join(two.root, NSIS, "WebBoard_0.0.1_x64-setup.exe"), "old");
  failsWith(release(two.root, "manifest", CURRENT, "--notes", "n"), "holds 2 .exe files", "remove all but the one to publish");
});

test("manifest refuses a Windows signature whose installer is missing, rather than leaving Windows out", async () => {
  const p = await withInstaller(await project());
  await rm(p.setup);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.setup}.sig has no installer beside it`);
});

test("check refuses a Windows entry whose installer is missing, changed, unsigned or at another url", async () => {
  const p = await withInstaller(await project());
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  const file = join(p.releases, "latest.json");
  const copy = join(p.releases, CURRENT, SETUP_NAME);
  const good = await readFile(file, "utf8");
  const edited = async (edit) => {
    const latest = JSON.parse(good);
    edit(latest.platforms["windows-x86_64"]);
    await writeFile(file, JSON.stringify(latest));
  };
  await edited((w) => delete w.signature);
  failsWith(release(p.root, "check", CURRENT), `the windows-x86_64 signature in ${file} is missing`);
  await edited((w) => {
    w.url = `https://webboard.rokass.org/releases/${CURRENT}/${DEB_NAME}`;
  });
  failsWith(release(p.root, "check", CURRENT), "gives platform windows-x86_64 the url", SETUP_NAME);
  await writeFile(file, good);
  await writeFile(copy, "MZ another build");
  failsWith(release(p.root, "check", CURRENT), `the windows-x86_64 signature in ${file} is not a signature of ${copy}`, `node scripts/release.mjs manifest ${CURRENT}`);
  await rm(copy);
  failsWith(release(p.root, "check", CURRENT), `${copy} is missing`);
});

test("manifest keeps the new version and the one before it, and deletes older ones", async () => {
  const p = await project();
  await Promise.all(
    ["0.0.1", "0.0.2", "0.0.10"].map(async (v) => {
      await mkdir(join(p.releases, v), { recursive: true });
      await writeFile(join(p.releases, v, "old.bin"), v);
      await writeFile(join(p.releases, v, `WebBoard_${v}_amd64.deb`), debOf({ version: v }));
    }),
  );
  assert.ok(MAJOR > 0 || MINOR > 0, "the repo version must be above 0.0.x for this fixture");
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual((await readdir(p.releases)).sort(), ["0.0.10", CURRENT, "WebBoard_amd64.deb", "latest.json"].sort());
  assert.equal(await readFile(join(p.releases, "0.0.10", "old.bin"), "utf8"), "0.0.10");
});

test("manifest refuses when releases already holds a newer version", async () => {
  const p = await project();
  await mkdir(join(p.releases, NEXT), { recursive: true });
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `already holds ${NEXT}, newer than ${CURRENT}`);
});

test("a missing .sig names the file and the signing command", async () => {
  const p = await project();
  await rm(`${p.deb}.sig`);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.deb}.sig is missing`, `run npx tauri signer sign -f ~/.tauri/webboard.key ${p.deb}`);
});

test("a .sig made with another key than tauri.conf.json's pubkey is refused by key id", async () => {
  const p = await project({ debKey: OTHER });
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.deb}.sig was signed with key`, "but the pubkey in src-tauri/tauri.conf.json is key", `run npx tauri signer sign -f ~/.tauri/webboard.key ${p.deb}`);
});

function rewriteSig(file, edit) {
  return readFile(file, "utf8").then((text) => {
    const lines = Buffer.from(text.trim(), "base64").toString("utf8").split("\n");
    return writeFile(file, Buffer.from(edit(lines).join("\n")).toString("base64"));
  });
}

test("a .sig of another file made with the right key is refused, naming both files and the signing command", async () => {
  const p = await project();
  const other = join(p.root, "other.deb");
  await writeFile(other, "!<arch>\nanother build\n");
  sign(KEY, other);
  await cp(`${other}.sig`, `${p.deb}.sig`);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.deb}.sig is not a signature of ${p.deb}`, `run npx tauri signer sign -f ~/.tauri/webboard.key ${p.deb}`);
  assert.equal(await readdir(p.releases).catch((e) => e.code), "ENOENT");
});

test("a missing .deb names the folder and how to build it", async () => {
  const p = await project();
  await rm(p.deb);
  await rm(`${p.deb}.sig`);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `no .deb in ${dirname(p.deb)}`, "npm run tauri build", "copy the .deb into this folder");
});

test("a .sig whose trusted comment was edited is refused", async () => {
  const p = await project();
  await rewriteSig(`${p.tarball}.sig`, (lines) => lines.map((l) => (l.startsWith("trusted comment: ") ? `${l}x` : l)));
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.tarball}.sig`, "trusted comment", `run npx tauri signer sign -f ~/.tauri/webboard.key ${p.tarball}`);
});

test("a .sig in another minisign algorithm than the prehashed ED is refused, naming it", async () => {
  const p = await project();
  await rewriteSig(`${p.deb}.sig`, (lines) => {
    const raw = Buffer.from(lines[1], "base64");
    raw.write("Ed", 0, "latin1");
    return [lines[0], raw.toString("base64"), ...lines.slice(2)];
  });
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.deb}.sig uses the minisign algorithm "Ed"`, '"ED"');
});

test("manifest clears an earlier attempt's files from releases/<v>/", async () => {
  const p = await project();
  await mkdir(join(p.releases, CURRENT), { recursive: true });
  await writeFile(join(p.releases, CURRENT, "WebBoard_0.0.9_amd64.deb"), "from an earlier attempt");
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual((await readdir(join(p.releases, CURRENT))).sort(), [DEB_NAME, TARBALL].sort());
});

test("an empty pubkey is refused and names the key generation command", async () => {
  const p = await project({ pubkey: "" });
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `plugins.updater.pubkey in ${join(p.root, "src-tauri", "tauri.conf.json")} is empty: generate a key pair with npx tauri signer generate -w ~/.tauri/webboard.key`, "~/.tauri/webboard.key.pub");
});

test("a version other than version:check's is refused", async () => {
  const p = await project();
  failsWith(release(p.root, "manifest", NEXT, "--notes", "n"), `${NEXT} is not the version every place`, `node scripts/version.mjs ${NEXT}`);
});

test("an artifact whose name carries another version is refused", async () => {
  const p = await project();
  const renamed = join(dirname(p.deb), `WebBoard_${NEXT}_amd64.deb`);
  await rename(p.deb, renamed);
  await rename(`${p.deb}.sig`, `${renamed}.sig`);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${renamed} is version ${NEXT}, not ${CURRENT}`);
  const q = await project({ tarballName: `WebBoard_${NEXT}_aarch64.app.tar.gz` });
  failsWith(release(q.root, "manifest", CURRENT, "--notes", "n"), `WebBoard_${NEXT}_aarch64.app.tar.gz is version ${NEXT}, not ${CURRENT}`);
});

test("an artifact over 25 MiB is refused", async () => {
  const p = await project();
  await truncate(p.deb, 25 * 1024 * 1024 + 1);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.deb} is ${25 * 1024 * 1024 + 1} bytes, over the 25 MiB`);
});

test("a tarball whose top-level entry is not WebBoard.app/ is refused", async () => {
  const p = await project();
  const stage = join(p.root, "other");
  await mkdir(join(stage, "Other.app"), { recursive: true });
  await writeFile(join(stage, "Other.app", "x"), "x");
  await appTree(stage, CURRENT);
  await tarOf(p.tarball, stage, ["WebBoard.app", "Other.app"]);
  sign(KEY, p.tarball);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `${p.tarball} holds Other.app/`, "node scripts/release.mjs tarball");
});

test("a tarball holding an AppleDouble ._ entry is refused", async () => {
  const p = await project();
  const stage = join(p.root, "doubled");
  await appTree(stage, CURRENT);
  await writeFile(join(stage, "WebBoard.app", "Contents", "._Info.plist"), "appledouble");
  await tarOf(p.tarball, stage, ["WebBoard.app"]);
  sign(KEY, p.tarball);
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), "AppleDouble entry WebBoard.app/Contents/._Info.plist");
});

test("two .deb files are refused rather than guessed between", async () => {
  const p = await project();
  await writeFile(join(dirname(p.deb), "WebBoard_0.0.1_amd64.deb"), "old");
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), "holds 2 .deb files", "remove all but the one to publish");
});

test("manifest needs notes and a version", async () => {
  const p = await project();
  failsWith(release(p.root, "manifest", CURRENT), "manifest needs --notes");
  failsWith(release(p.root, "manifest", "--notes", "n"), "usage: node scripts/release.mjs manifest");
});

const onMac = { skip: process.platform !== "darwin" ? "tarball packs with the Mac's bsdtar" : false };

test("tarball packs the built WebBoard.app as the single top-level entry with no AppleDouble entries", onMac, async (t) => {
  const p = await project();
  await rm(p.tarball);
  await rm(`${p.tarball}.sig`);
  await writeFile(join(p.root, MAC, "WebBoard_0.0.1_aarch64.app.tar.gz"), "old");
  await writeFile(join(p.root, MAC, "WebBoard_0.0.1_aarch64.app.tar.gz.sig"), "old");
  await appTree(join(p.root, MAC), CURRENT);
  const marked = join(p.root, MAC, "WebBoard.app", "Contents", "MacOS", "webboard");
  must("xattr", ["-w", "org.rokass.webboard.test", "marked", marked]);
  const plain = join(p.root, "plain.tar.gz");
  must("/usr/bin/tar", ["-czf", plain, "-C", join(p.root, MAC), "WebBoard.app"]);
  const plainList = tarNames(await readFile(plain));
  assert.ok(plainList.includes("WebBoard.app/Contents/MacOS/._webboard"), `plain bsdtar wrote no ._ entry for the marked file, so this test proves nothing: ${plainList.join(", ")}`);
  t.diagnostic(
    must("tar", ["-tzf", plain]).stdout.includes("._")
      ? "note: this host's tar -t lists ._ entries"
      : "note: this host's tar -t hides the ._ entries tarNames reads, which is why release.mjs reads the headers itself",
  );

  const r = release(p.root, "tarball");
  assert.equal(r.status, 0, r.stderr);
  const out = join(p.root, MAC, TARBALL);
  const list = tarNames(await readFile(out));
  assert.ok(list.length >= 3);
  assert.equal(list[0].replace(/\/$/, ""), "WebBoard.app");
  assert.deepEqual(list.filter((e) => e !== "WebBoard.app/" && !e.startsWith("WebBoard.app/")), []);
  assert.deepEqual(list.filter((e) => e.split("/").some((part) => part.startsWith("._"))), []);
  assert.ok(list.includes("WebBoard.app/Contents/MacOS/webboard"));
  assert.deepEqual((await readdir(join(p.root, MAC))).filter((n) => n.endsWith(".tar.gz") || n.endsWith(".sig")), [TARBALL]);
});

test("tarball refuses a built app whose version is not the repo's", onMac, async () => {
  const p = await project();
  await appTree(join(p.root, MAC), NEXT);
  failsWith(release(p.root, "tarball"), `is version ${NEXT}, but the repo is ${CURRENT}`);
});

test("tarNames reads every header name, pax and ustar alike", async () => {
  const dir = await mkdtemp(join(tmpdir(), "webboard-tarnames-"));
  ROOTS.push(dir);
  const deep = join(dir, "WebBoard.app", "Contents", "Resources", "a".repeat(90), "b".repeat(90));
  await mkdir(deep, { recursive: true });
  await writeFile(join(deep, "c".repeat(60)), "x");
  const out = join(dir, "t.tar.gz");
  must("tar", ["-czf", out, "-C", dir, "WebBoard.app"]);
  const names = tarNames(await readFile(out));
  assert.ok(names.includes(`WebBoard.app/Contents/Resources/${"a".repeat(90)}/${"b".repeat(90)}/${"c".repeat(60)}`), names.join("\n"));
});

const GNU_MAGIC = "ustar  \0";
const USTAR_MAGIC = "ustar\u000000";

function header({ name, size, magic, at345 = "" }) {
  const b = Buffer.alloc(512);
  b.write(name, 0, "latin1");
  b.write("0000644\0", 100, "latin1");
  b.write("0000000\0", 108, "latin1");
  b.write("0000000\0", 116, "latin1");
  b.write(typeof size === "string" ? size : `${size.toString(8).padStart(11, "0")}\0`, 124, "latin1");
  b.write("15100000000\0", 136, "latin1");
  b.write("        ", 148, "latin1");
  b.write("0", 156, "latin1");
  b.write(magic, 257, "latin1");
  b.write(at345, 345, "latin1");
  const sum = b.reduce((a, x) => a + x, 0);
  b.write(`${sum.toString(8).padStart(6, "0")}\0 `, 148, "latin1");
  return b;
}

const archive = (...blocks) => gzipSync(Buffer.concat([...blocks, Buffer.alloc(1024)]));
const body = (text) => Buffer.concat([Buffer.from(text), Buffer.alloc(512 - text.length)]);

test("tarNames reads the ustar prefix, and ignores what a GNU header keeps at the same offset", () => {
  assert.deepEqual(tarNames(archive(header({ name: "webboard", size: 0, magic: USTAR_MAGIC, at345: "WebBoard.app/Contents/MacOS" }))), ["WebBoard.app/Contents/MacOS/webboard"]);
  assert.deepEqual(tarNames(archive(header({ name: "WebBoard.app/Contents/MacOS/webboard", size: 0, magic: GNU_MAGIC, at345: "15100000000\0" }))), ["WebBoard.app/Contents/MacOS/webboard"]);
});

test("tarNames refuses a size field that is not all octal digits, naming the byte offset and the field", () => {
  const good = header({ name: "WebBoard.app/a", size: 1, magic: USTAR_MAGIC });
  const corrupt = header({ name: "WebBoard.app/b", size: "0000000001x\0", magic: USTAR_MAGIC });
  assert.throws(() => tarNames(archive(good, body("a"), corrupt, body("b"))), { message: 'tar entry at byte 1024 has the size field "0000000001x", which is not octal digits' });
  const padded = header({ name: "WebBoard.app/c", size: " 0000000001 ", magic: USTAR_MAGIC });
  assert.deepEqual(tarNames(archive(padded, body("c"))), ["WebBoard.app/c"]);
});

test("tarEntries lets a file system error through as itself; only a parse error is called not a tarball", async () => {
  const dir = await mkdtemp(join(tmpdir(), "webboard-tarentries-"));
  ROOTS.push(dir);
  await assert.rejects(tarEntries(dir), (e) => e.code === "EISDIR" && !e.message.includes("gzip tarball"));
  await assert.rejects(tarEntries(join(dir, "missing.tar.gz")), (e) => e.code === "ENOENT" && !e.message.includes("gzip tarball"));
  const junk = join(dir, "junk.tar.gz");
  await writeFile(junk, "not gzip");
  await assert.rejects(tarEntries(junk), { message: new RegExp(`^${junk.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&")} is not a gzip tarball WebBoard can read: `) });
});

function releaseAsync(root, ...args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [TOOL, ...args, "--root", root], { encoding: "utf8" }, (error, stdout, stderr) => {
      if (error !== null && typeof error.code !== "number") reject(error);
      else resolve({ status: error === null ? 0 : error.code, stdout, stderr });
    });
  });
}

async function live(status, body, android = { status: 404, body: "" }) {
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    const answer = req.url === "/releases/android.json" ? android : { status, body };
    res.writeHead(answer.status, { "content-type": "application/json" });
    res.end(answer.body);
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/releases/latest.json`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function dropping() {
  const requests = [];
  const server = createServer((req) => {
    requests.push(req.url);
    req.socket.destroy();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return {
    url: `http://127.0.0.1:${server.address().port}/releases/latest.json`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function published() {
  const p = await project();
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  return p;
}

const DEPLOYED = [
  "/releases/latest.json",
  `/releases/${CURRENT}/${TARBALL}`,
  `/releases/${CURRENT}/${DEB_NAME}`,
  "/releases/WebBoard_amd64.deb",
];

test("check passes when the checkout's latest.json offers the live version, and lists the release files a deploy carries", async () => {
  const p = await published();
  const server = await live(200, JSON.stringify({ version: CURRENT, notes: "n" }));
  try {
    const r = await releaseAsync(p.root, "check", "--live", server.url);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(server.requests, ["/releases/latest.json", "/releases/android.json"]);
    assert.equal(r.stdout, [`release: ${join(p.releases, "latest.json")} offers ${CURRENT}, the same as ${server.url}`, ...DEPLOYED.map((f) => `  ${f}`), ""].join("\n"));
  } finally {
    await server.close();
  }
});

test("check refuses a checkout that holds no release, before it reads the live one", async () => {
  const p = await project();
  const server = await live(200, JSON.stringify({ version: CURRENT }));
  try {
    failsWith(await releaseAsync(p.root, "check", "--live", server.url), `${join(p.releases, "latest.json")} is missing`, "Deploy from the checkout where node scripts/release.mjs manifest wrote the release that is live.");
    assert.deepEqual(server.requests, []);
  } finally {
    await server.close();
  }
});

test("check refuses a checkout whose release is not the live one, naming both versions", async () => {
  const p = await published();
  const server = await live(200, JSON.stringify({ version: NEXT }));
  try {
    failsWith(await releaseAsync(p.root, "check", "--live", server.url), `offers ${CURRENT}, but ${server.url} offers ${NEXT}`, `Deploy from the checkout that holds ${NEXT}`);
  } finally {
    await server.close();
  }
});

test("check <v> passes for the version being published without reading the live desktop release", async () => {
  const p = await published();
  const server = await live(200, JSON.stringify({ version: NEXT }));
  try {
    const r = await releaseAsync(p.root, "check", CURRENT, "--live", server.url);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(server.requests, ["/releases/android.json"]);
    assert.equal(r.stdout, [`release: ${join(p.releases, "latest.json")} offers ${CURRENT}, the version being published`, ...DEPLOYED.map((f) => `  ${f}`), ""].join("\n"));
  } finally {
    await server.close();
  }
});

test("check <v> refuses a checkout whose latest.json offers another version", async () => {
  const p = await published();
  failsWith(release(p.root, "check", NEXT), `${join(p.releases, "latest.json")} offers ${CURRENT}, not ${NEXT}, the version being published`, `node scripts/release.mjs manifest ${NEXT}`);
});

test("check refuses a release that lacks a file the deploy must carry", async () => {
  const p = await published();
  await rm(join(p.releases, "WebBoard_amd64.deb"));
  failsWith(release(p.root, "check", CURRENT), `${join(p.releases, "WebBoard_amd64.deb")} is missing`);
  const q = await published();
  await rm(join(q.releases, CURRENT, DEB_NAME));
  failsWith(release(q.root, "check", CURRENT), `${join(q.releases, CURRENT, DEB_NAME)} is missing`);
});

test("check verifies the signature of every platform, not of Windows alone", async () => {
  for (const [platform, name] of [["darwin-aarch64", TARBALL], ["linux-x86_64-deb", DEB_NAME]]) {
    const p = await published();
    const file = join(p.releases, "latest.json");
    const copy = join(p.releases, CURRENT, name);
    const good = await readFile(file, "utf8");
    const edited = async (edit) => {
      const latest = JSON.parse(good);
      edit(latest.platforms);
      await writeFile(file, JSON.stringify(latest));
    };
    await edited((all) => delete all[platform].signature);
    failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), `the ${platform} signature in ${file} is missing`);
    await edited((all) => {
      all[platform].url = `https://webboard.rokass.org/releases/WebBoard_amd64.deb`;
    });
    failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), `gives platform ${platform} the url`, name);
    await edited((all) => {
      all["darwin-x86_64"] = all[platform];
    });
    failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), `${file} names the platform darwin-x86_64, which is none of darwin-aarch64, linux-x86_64-deb, windows-x86_64`);
    await writeFile(file, good);
    await writeFile(copy, "another build");
    failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), `the ${platform} signature in ${file} is not a signature of ${copy}`, `node scripts/release.mjs manifest ${CURRENT}`);
  }
});

test("check refuses a first-install .deb that is not the versioned package", async () => {
  const p = await published();
  const first = join(p.releases, "WebBoard_amd64.deb");
  await writeFile(first, "!<arch>\nan older package\n");
  failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), `${first} is not the same file as ${join(p.releases, CURRENT, DEB_NAME)}`, `node scripts/release.mjs manifest ${CURRENT}`);
});

/** Serves a copy of the release folder under /releases/, as a deploy does. */
async function deployed(p, change = async () => undefined) {
  const dir = await mkdtemp(join(tmpdir(), "webboard-release-live-"));
  ROOTS.push(dir);
  await cp(p.releases, dir, { recursive: true });
  await change(dir);
  const requests = [];
  const server = createServer((req, res) => {
    requests.push(req.url);
    readFile(join(dir, req.url.slice("/releases/".length))).then(
      (bytes) => res.writeHead(200).end(bytes),
      () => res.writeHead(404).end(),
    );
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}/releases/`;
  try {
    return { r: await releaseAsync(p.root, "verify-live", "--live", `${base}latest.json`), base, requests };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

test("verify-live downloads every published file and finds each the same as the local one", async () => {
  const p = await withInstaller(await project());
  const m = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(m.status, 0, m.stderr);
  const files = ["latest.json", `${CURRENT}/${TARBALL}`, `${CURRENT}/${DEB_NAME}`, `${CURRENT}/${SETUP_NAME}`, "WebBoard_amd64.deb"];
  const plain = await deployed(p);
  assert.equal(plain.r.status, 0, plain.r.stderr);
  assert.deepEqual([...plain.requests].sort(), [...files, "android.json"].map((f) => `/releases/${f}`).sort());
  assert.ok(plain.r.stdout.includes(`offers ${CURRENT}, and all 5 published files are the ones in ${p.releases}`), plain.r.stdout);
  const withPhone = await withApk(p);
  const a = release(p.root, "android", CURRENT);
  assert.equal(a.status, 0, a.stderr);
  const both = await deployed(withPhone);
  assert.equal(both.r.status, 0, both.r.stderr);
  assert.deepEqual([...both.requests].sort(), [...files, "android.json", "WebBoard.apk"].map((f) => `/releases/${f}`).sort());
  assert.ok(both.r.stdout.includes(`  /releases/WebBoard.apk  ${GOOD_APK.length} bytes, SHA-256 ${sha256(GOOD_APK)}\n`), both.r.stdout);
});

test("verify-live names every published file that is changed or missing", async () => {
  const p = await publishedWithAndroid();
  const { r, base } = await deployed(p, async (dir) => {
    await writeFile(join(dir, CURRENT, TARBALL), "damaged");
    await writeFile(join(dir, "WebBoard.apk"), "damaged");
    await rm(join(dir, "WebBoard_amd64.deb"));
  });
  failsWith(
    r,
    "3 of 6 published files are not this checkout's",
    `${base}${CURRENT}/${TARBALL} is not the same file as ${join(p.releases, CURRENT, TARBALL)}: 7 bytes, SHA-256 ${sha256("damaged")} online`,
    `${base}WebBoard.apk is not the same file as ${p.copy}`,
    `${base}WebBoard_amd64.deb answered 404, not 200`,
  );
  const same = await deployed(p, async (dir) => {
    const latest = JSON.parse(await readFile(join(dir, "latest.json"), "utf8"));
    await writeFile(join(dir, "latest.json"), JSON.stringify({ ...latest, notes: "other" }));
  });
  failsWith(same.r, "1 of 6 published files", `${same.base}latest.json is not the same file as`);
});

test("verify-live refuses a live release or Android download that is not this checkout's, and a damaged local one before it asks", async () => {
  const p = await publishedWithAndroid();
  const other = await deployed(p, (dir) => writeFile(join(dir, "latest.json"), JSON.stringify({ version: NEXT, platforms: {} })));
  failsWith(other.r, `${other.base}latest.json offers ${NEXT}, but ${join(p.releases, "latest.json")} offers ${CURRENT}`);
  const gone = await deployed(p, (dir) => rm(join(dir, "android.json")));
  failsWith(gone.r, `${gone.base}android.json answered 404, but ${p.info} offers Android ${CURRENT}`);
  const none = await deployed(p, (dir) => rm(join(dir, "latest.json")));
  failsWith(none.r, `${none.base}latest.json answered 404, not 200`);
  const plain = await published();
  const extra = await deployed(plain, (dir) => writeFile(join(dir, "android.json"), offering().body));
  failsWith(extra.r, `${extra.base}android.json offers Android ${CURRENT}`, `${join(plain.releases, "android.json")} is missing`);
  await writeFile(join(p.releases, CURRENT, TARBALL), "damaged here");
  const local = await deployed(p);
  failsWith(local.r, `is not a signature of ${join(p.releases, CURRENT, TARBALL)}`);
  assert.deepEqual(local.requests, []);
});

test("verify-live fails loudly when the live server drops the connection, and takes no version and no --notes", async () => {
  const p = await published();
  const dropped = await dropping();
  try {
    failsWith(await releaseAsync(p.root, "verify-live", "--live", dropped.url), `could not read ${dropped.url}: `);
  } finally {
    await dropped.close();
  }
  failsWith(release(p.root, "verify-live", CURRENT), `unexpected argument ${CURRENT}`);
  failsWith(release(p.root, "verify-live", "--notes", "n"), "usage: node scripts/release.mjs verify-live");
});

test("check fails loudly when the live latest.json cannot be read or names no version", async () => {
  const p = await published();
  const missing = await live(404, JSON.stringify({ error: "not_found" }));
  try {
    failsWith(await releaseAsync(p.root, "check", "--live", missing.url), `${missing.url} answered 404, not 200`, "node scripts/release.mjs check <major.minor.patch>");
  } finally {
    await missing.close();
  }
  const odd = await live(200, JSON.stringify({ release: CURRENT }));
  try {
    failsWith(await releaseAsync(p.root, "check", "--live", odd.url), `${odd.url} carries no major.minor.patch version`);
  } finally {
    await odd.close();
  }
  const dropped = await dropping();
  try {
    failsWith(await releaseAsync(p.root, "check", "--live", dropped.url), `could not read ${dropped.url}: `);
    assert.deepEqual(dropped.requests, ["/releases/latest.json"]);
  } finally {
    await dropped.close();
  }
});

test("check takes one version at most, and no --notes", async () => {
  const p = await published();
  failsWith(release(p.root, "check", "1.2"), "usage: node scripts/release.mjs check [<major.minor.patch>]");
  failsWith(release(p.root, "check", CURRENT, NEXT), `unexpected argument ${NEXT}`);
  failsWith(release(p.root, "check", "--notes", "n"), "check takes no --notes");
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n", "--live", "http://127.0.0.1:1/"), "only check and verify-live take --live");
});

const u32 = (...numbers) => {
  const b = Buffer.alloc(4 * numbers.length);
  numbers.forEach((n, i) => b.writeUInt32LE(n, 4 * i));
  return b;
};
const u64 = (n) => u32(n, 0);
const prefixed = (...parts) => {
  const all = Buffer.concat(parts);
  return Buffer.concat([u32(all.length), all]);
};
const der = (tag, ...parts) => {
  const all = Buffer.concat(parts);
  const length = all.length < 128 ? [all.length] : [0x82, all.length >> 8, all.length & 255];
  return Buffer.concat([Buffer.from([tag, ...length]), all]);
};

function apkKey(type, options, oid, algorithm, hash) {
  const { publicKey, privateKey } = generateKeyPairSync(type, options);
  const spki = publicKey.export({ type: "spki", format: "der" });
  const signedWith = der(0x30, Buffer.from(oid, "hex"));
  const name = der(0x30, der(0x31, der(0x30, Buffer.from("0603550403", "hex"), der(0x0c, Buffer.from("release test")))));
  const validity = der(0x30, der(0x17, Buffer.from("260101000000Z")), der(0x17, Buffer.from("490101000000Z")));
  const facts = der(0x30, der(0x02, Buffer.from([1])), signedWith, name, validity, name, spki);
  const certificate = der(0x30, facts, signedWith, der(0x03, Buffer.from([0]), signWith("sha256", facts, privateKey)));
  return { privateKey, spki, certificate, algorithm, hash, pin: new X509Certificate(certificate).fingerprint256 };
}

const EC = apkKey("ec", { namedCurve: "P-256" }, "06082a8648ce3d040302", 0x0201, "sha256");
const RSA = apkKey("rsa", { modulusLength: 2048 }, "06092a864886f70d01010b0500", 0x0104, "sha512");
const V2 = 0x7109871a;
const V3 = 0xf05368c0;
const PADDING = 0x42726577;
const CHUNK = 1024 * 1024;

const libraryOf = (abi) => `lib/${abi}/libwebboard_lib.so`;

/** @param {Buffer} data @param {string[]} libraries */
function zip(data, libraries) {
  let entries = Buffer.alloc(0);
  let directory = Buffer.alloc(0);
  const files = [["classes.dex", data], ...libraries.map((l) => (typeof l === "string" ? [l, Buffer.from(program())] : [l.name, Buffer.from(program(l.commit)), true]))];
  for (const [path, plain, packed = false] of files) {
    const content = packed ? deflateRawSync(plain) : plain;
    const name = Buffer.from(path);
    const facts = Buffer.alloc(26);
    facts.writeUInt16LE(20, 0);
    facts.writeUInt16LE(packed ? 8 : 0, 4);
    facts.writeUInt16LE(0x21, 8);
    facts.writeUInt32LE(crc32(plain), 10);
    facts.writeUInt32LE(content.length, 14);
    facts.writeUInt32LE(plain.length, 18);
    facts.writeUInt16LE(name.length, 22);
    directory = Buffer.concat([directory, u32(0x02014b50), Buffer.from([20, 0]), facts, Buffer.alloc(10), u32(entries.length), name]);
    entries = Buffer.concat([entries, u32(0x04034b50), facts, name, content]);
  }
  const end = (at) => Buffer.concat([u32(0x06054b50, 0), Buffer.from([files.length, 0, files.length, 0]), u32(directory.length, at), Buffer.alloc(2)]);
  return { entries, directory, end };
}

function contentDigest(hash, parts) {
  const digests = [];
  for (const part of parts) {
    for (let at = 0; at < part.length; at += CHUNK) {
      const chunk = part.subarray(at, at + CHUNK);
      digests.push(createHash(hash).update(Buffer.from([0xa5])).update(u32(chunk.length)).update(chunk).digest());
    }
  }
  return createHash(hash).update(Buffer.from([0x5a])).update(u32(digests.length)).update(Buffer.concat(digests)).digest();
}

/** One signer: `key` gives the certificate, `by` the key that signs. */
function signer({ id, key, by = key }, parts) {
  const range = id === V2 ? Buffer.alloc(0) : u32(29, 0x7fffffff);
  const digests = prefixed(prefixed(u32(key.algorithm), prefixed(contentDigest(key.hash, parts))));
  const data = Buffer.concat([digests, prefixed(prefixed(key.certificate)), range, prefixed()]);
  const signature = prefixed(prefixed(u32(key.algorithm), prefixed(signWith(key.hash, data, by.privateKey))));
  return prefixed(prefixed(data), range, signature, prefixed(key.spki));
}

const DATA = Buffer.alloc(2 * CHUNK + 7, "webboard");

function apkOf(blocks, libraries = ABIS.map(libraryOf)) {
  const { entries, directory, end } = zip(DATA, libraries);
  const parts = [entries, directory, end(entries.length)];
  const pairs = blocks.map((b) => {
    const value = b.value ?? prefixed(...(b.signers ?? [b]).map((one) => signer({ ...one, id: b.id }, parts)));
    return Buffer.concat([u64(value.length + 4), u32(b.id), value]);
  });
  const size = u64(pairs.reduce((sum, b) => sum + b.length, 24));
  const block = Buffer.concat([size, ...pairs, size, Buffer.from("APK Sig Block 42")]);
  return Buffer.concat([entries, block, directory, end(entries.length + block.length)]);
}

const unsignedApk = () => {
  const { entries, directory, end } = zip(DATA, ABIS.map(libraryOf));
  return Buffer.concat([entries, directory, end(entries.length)]);
};
const GOOD_APK = apkOf([{ id: V2, key: EC }, { id: V3, key: EC }, { id: PADDING, value: Buffer.alloc(300) }]);

async function withApk(p, o = {}) {
  const dir = join(p.root, APKS);
  await mkdir(dir, { recursive: true });
  const properties = await readFile(join(REPO, ANDROID, "gradle.properties"), "utf8");
  const set = (text, name, value) => {
    assert.match(text, new RegExp(`^${name}=.*$`, "m"));
    return text.replace(new RegExp(`^${name}=.*$`, "m"), `${name}=${value}`);
  };
  const values = [["webboard.certificate", o.pin ?? EC.pin], ["webboard.build", o.build ?? 1], ["abiList", o.abiList ?? ABIS.join(",")]];
  await writeFile(join(p.root, ANDROID, "gradle.properties"), values.reduce((text, [key, value]) => set(text, key, value), properties));
  const name = o.name ?? APK_NAME;
  const apk = join(dir, name);
  await writeFile(apk, o.apk ?? GOOD_APK);
  await writeFile(
    join(dir, "output-metadata.json"),
    JSON.stringify({
      version: 3,
      artifactType: { type: "APK", kind: "Directory" },
      applicationId: o.applicationId ?? "org.rokass.webboard",
      variantName: "universalRelease",
      elements: [{ type: "SINGLE", filters: [], attributes: [], versionCode: o.versionCode ?? VERSION_CODE, versionName: o.versionName ?? CURRENT, outputFile: o.outputFile ?? name }],
      elementType: "File",
    }),
  );
  return { ...p, apk, info: join(p.releases, "android.json"), copy: join(p.releases, "WebBoard.apk") };
}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

test("android copies the signed APK to WebBoard.apk, describes it in android.json and prints what the website shows", async () => {
  const p = await withApk(await checkout());
  const r = release(p.root, "android", CURRENT);
  assert.equal(r.status, 0, r.stderr);
  const offer = JSON.parse(await readFile(p.info, "utf8"));
  assert.deepEqual(Object.keys(offer), ["version", "versionCode", "size", "sha256", "minSdk", "pub_date"]);
  const gradle = await readFile(join(REPO, ANDROID, "app", "build.gradle.kts"), "utf8");
  assert.deepEqual({ ...offer, pub_date: "" }, { version: CURRENT, versionCode: VERSION_CODE, size: GOOD_APK.length, sha256: sha256(GOOD_APK), minSdk: Number(/ minSdk = (\d+)/.exec(gradle)[1]), pub_date: "" });
  assert.match(offer.pub_date, RFC3339_UTC);
  assert.deepEqual(await readFile(p.copy), GOOD_APK);
  assert.deepEqual((await readdir(p.releases)).sort(), ["WebBoard.apk", "android.json"]);
  ["https://webboard.rokass.org/releases/WebBoard.apk", CURRENT, `${GOOD_APK.length} bytes`, sha256(GOOD_APK)].forEach((fact) => assert.ok(r.stdout.includes(` ${fact}\n`), `stdout lacks ${fact}:\n${r.stdout}`));
});

async function androidRefuses(o, ...parts) {
  const p = await withApk(await checkout(), o);
  failsWith(release(p.root, "android", CURRENT), ...parts);
  assert.equal(await readdir(p.releases).catch((e) => e.code), "ENOENT");
}

test("android refuses an APK of another version, version code or application", async () => {
  const p = await withApk(await checkout());
  failsWith(release(p.root, "android", NEXT), `${NEXT} is not the version every place`, `node scripts/version.mjs ${NEXT}`);
  await androidRefuses({ applicationId: "org.rokass.webboard.debug" }, 'names the application "org.rokass.webboard.debug", not org.rokass.webboard');
  await androidRefuses({ versionName: NEXT }, `names version "${NEXT}", not ${CURRENT}`);
  await androidRefuses({ versionCode: VERSION_CODE + 1 }, `gives the version code ${VERSION_CODE + 1}, not ${VERSION_CODE}`, "webboard.build 1");
  await androidRefuses({ build: 2 }, `gives the version code ${VERSION_CODE}, not ${VERSION_CODE + 1}`, "webboard.build 2");
  await androidRefuses({ build: 100, versionCode: VERSION_CODE + 99 }, 'is "100", not a number from 1 to 99');
});

test("android takes version code build 99, the last one before the next patch version", async () => {
  const p = await withApk(await checkout(), { build: 99, versionCode: VERSION_CODE + 98 });
  const r = release(p.root, "android", CURRENT);
  assert.equal(r.status, 0, r.stderr);
  assert.equal(JSON.parse(await readFile(p.info, "utf8")).versionCode, VERSION_CODE + 98);
});

test("android refuses a missing, doubled or undescribed APK", async () => {
  const p = await withApk(await checkout());
  await writeFile(join(dirname(p.apk), "app-universal-release-unsigned.apk"), "old");
  failsWith(release(p.root, "android", CURRENT), "holds 2 .apk files", "remove all but the one to publish");
  await rm(p.apk);
  await rm(join(dirname(p.apk), "app-universal-release-unsigned.apk"));
  failsWith(release(p.root, "android", CURRENT), `no .apk in ${dirname(p.apk)}`, "npm run tauri -- android build --apk");
  await androidRefuses({ outputFile: "app-arm64-release.apk" }, "output-metadata.json does not describe", APK_NAME);
  const q = await withApk(await checkout());
  await rm(join(dirname(q.apk), "output-metadata.json"));
  failsWith(release(q.root, "android", CURRENT), "output-metadata.json is missing");
});

test("android refuses an APK that is unsigned, or signed without scheme v2 or v3", async () => {
  await androidRefuses({ name: "app-universal-release-unsigned.apk" }, "app-universal-release-unsigned.apk is unsigned", "keystore.properties");
  await androidRefuses({ apk: unsignedApk() }, "has no APK Signature Scheme v2 or v3 block");
  await androidRefuses({ apk: apkOf([{ id: PADDING, value: Buffer.alloc(300) }]) }, "has no APK Signature Scheme v2 or v3 block");
  await androidRefuses({ apk: Buffer.from("not a zip file, but long enough to be read as one") }, "it has no End of Central Directory");
});

test("android refuses a certificate other than the pinned one in any scheme block", async () => {
  await androidRefuses({ apk: apkOf([{ id: V2, key: RSA }]) }, `was signed with the certificate ${RSA.pin}, but webboard.certificate in src-tauri/gen/android/gradle.properties is ${EC.pin}`);
  await androidRefuses({ apk: apkOf([{ id: V2, key: EC }, { id: V3, key: RSA }]) }, `was signed with the certificate ${RSA.pin}`);
  await androidRefuses({ apk: apkOf([{ id: V2, key: RSA }, { id: V3, key: EC }]) }, `was signed with the certificate ${RSA.pin}`);
  await androidRefuses({ apk: apkOf([{ id: V3, key: EC }, { id: 0x1b93ad61, key: RSA }]) }, `was signed with the certificate ${RSA.pin}`);
  await androidRefuses({ apk: apkOf([{ id: V2, signers: [{ key: EC }, { key: RSA }] }]) }, "its v2 block holds 2 signers, not one");
});

test("android refuses an APK changed after signing, or one that only carries the pinned certificate", async () => {
  const changed = Buffer.from(GOOD_APK);
  changed[CHUNK + 5] ^= 1;
  await androidRefuses({ apk: changed }, "it was changed after its v2 signature was made");
  const other = apkKey("ec", { namedCurve: "P-256" }, "06082a8648ce3d040302", 0x0201, "sha256");
  await androidRefuses({ apk: apkOf([{ id: V3, key: EC, by: other }]) }, "its v3 signature was not made with its certificate's key");
  await androidRefuses({ apk: apkOf([{ id: V2, value: u32(400) }]) }, "a field of its signing block runs past the end");
});

test("android takes v2 or v3 alone, RSA or EC, and a pin without colons", async () => {
  const taken = async (o) => {
    const p = await withApk(await checkout(), o);
    const r = release(p.root, "android", CURRENT);
    assert.equal(r.status, 0, r.stderr);
  };
  await taken({ apk: apkOf([{ id: V2, key: RSA }]), pin: RSA.pin });
  await taken({ apk: apkOf([{ id: V3, key: EC }]), pin: EC.pin.replaceAll(":", "").toLowerCase() });
});

test("android refuses an APK that lacks a processor type the project ships, and names what is missing", async () => {
  const cargo = await readFile(join(REPO, "src-tauri", "Cargo.toml"), "utf8");
  assert.equal(libraryOf("x86_64"), `lib/x86_64/lib${/^\[lib\]\nname = "(.*)"$/m.exec(cargo)[1]}.so`);
  assert.deepEqual(ABIS, ["arm64-v8a", "armeabi-v7a", "x86_64"]);
  const holding = (...libraries) => apkOf([{ id: V2, key: EC }], libraries);
  const [arm64, arm, x86] = ABIS.map(libraryOf);
  const listed = "abiList in src-tauri/gen/android/gradle.properties";
  await androidRefuses({ apk: holding(arm64) }, `has no libwebboard_lib.so for armeabi-v7a, x86_64, which ${listed} names`, "npm run tauri -- android build --apk without --target");
  await androidRefuses({ apk: holding(arm64, x86) }, `has no libwebboard_lib.so for armeabi-v7a, which ${listed} names`);
  await androidRefuses({ apk: holding() }, "has no libwebboard_lib.so for arm64-v8a, armeabi-v7a, x86_64, which");
  await androidRefuses({ apk: holding(arm64, arm, "lib/x86_64/libother.so") }, "has no libwebboard_lib.so for x86_64, which");
});

test("android takes the processor types from gradle.properties, and an APK that holds more", async () => {
  const p = await withApk(await checkout(), { abiList: "arm64-v8a, x86_64", apk: apkOf([{ id: V2, key: EC }], ["x86_64", "x86", "arm64-v8a"].map(libraryOf)) });
  const r = release(p.root, "android", CURRENT);
  assert.equal(r.status, 0, r.stderr);
  await androidRefuses({ abiList: "riscv64,x86_64" }, "has no libwebboard_lib.so for riscv64, which");
  await androidRefuses({ abiList: "" }, `abiList in `, `${join(ANDROID, "gradle.properties")} is empty`);
});

test("android without a pinned certificate says how to print it and where it goes", async () => {
  const how = ["keytool -list -v -keystore <keystore> -alias <alias>", "put its SHA256 fingerprint there"];
  await androidRefuses({ pin: "" }, `webboard.certificate in `, `${join(ANDROID, "gradle.properties")} is empty`, ...how);
  await androidRefuses({ pin: "AB:CD" }, 'is "AB:CD", not a SHA-256 fingerprint', ...how);
});

test("android refuses an APK over 25 MiB", async () => {
  const p = await withApk(await checkout());
  await truncate(p.apk, 25 * 1024 * 1024 + 1);
  failsWith(release(p.root, "android", CURRENT), `${p.apk} is ${25 * 1024 * 1024 + 1} bytes, over the 25 MiB`);
});

test("android refuses to replace a newer version code, and replaces the same or an older one", async () => {
  const p = await withApk(await checkout());
  await mkdir(p.releases, { recursive: true });
  const holds = (versionCode) => writeFile(p.info, JSON.stringify({ version: CURRENT, versionCode, size: 3, sha256: sha256("old") }));
  await writeFile(p.copy, "old");
  await holds(VERSION_CODE + 1);
  failsWith(release(p.root, "android", CURRENT), `already offers Android ${CURRENT} (version code ${VERSION_CODE + 1}), newer than ${VERSION_CODE}`);
  assert.equal(await readFile(p.copy, "utf8"), "old");
  for (const versionCode of [VERSION_CODE, VERSION_CODE - 1]) {
    await holds(versionCode);
    const r = release(p.root, "android", CURRENT);
    assert.equal(r.status, 0, r.stderr);
    assert.deepEqual(await readFile(p.copy), GOOD_APK);
  }
});

test("android needs a version, and takes no --notes", async () => {
  const p = await checkout();
  failsWith(release(p.root, "android"), "usage: node scripts/release.mjs android <major.minor.patch>");
  failsWith(release(p.root, "android", CURRENT, "--notes", "n"), "android takes no --notes");
});

function apksigner() {
  const tools = join(process.env.ANDROID_HOME ?? "", "build-tools");
  if (process.env.ANDROID_HOME === undefined || !existsSync(tools)) return null;
  return readdirSync(tools).map((v) => join(tools, v, "apksigner")).find((f) => existsSync(f) && run(f, ["version"]).status === 0) ?? null;
}

const APKSIGNER = apksigner();

test("apkSigners reads what the SDK's apksigner signs", { skip: APKSIGNER === null ? "needs an apksigner that runs, in ANDROID_HOME" : false }, async () => {
  const dir = await mkdtemp(join(tmpdir(), "webboard-apksigner-"));
  ROOTS.push(dir);
  const at = (name) => join(dir, name);
  await writeFile(at("unsigned.apk"), unsignedApk());
  for (const key of [EC, RSA]) {
    await writeFile(at("key.pk8"), key.privateKey.export({ type: "pkcs8", format: "der" }));
    await writeFile(at("cert.der"), key.certificate);
    for (const [v2, v3] of [[true, true], [true, false], [false, true]]) {
      must(APKSIGNER, ["sign", "--key", at("key.pk8"), "--cert", at("cert.der"), "--min-sdk-version", "29", "--v1-signing-enabled", "false", "--v2-signing-enabled", `${v2}`, "--v3-signing-enabled", `${v3}`, "--out", at("signed.apk"), at("unsigned.apk")]);
      assert.deepEqual(apkSigners(await readFile(at("signed.apk"))).map((c) => c.fingerprint256), [v2, v3].filter(Boolean).map(() => key.pin));
    }
  }
});

test("manifest leaves WebBoard.apk and android.json as they are", async () => {
  const p = await withApk(await project());
  const a = release(p.root, "android", CURRENT);
  assert.equal(a.status, 0, a.stderr);
  const info = await readFile(p.info);
  await mkdir(join(p.releases, "0.0.1"), { recursive: true });
  await mkdir(join(p.releases, "0.0.2"), { recursive: true });
  await writeFile(join(p.releases, "0.0.2", "WebBoard_0.0.2_amd64.deb"), debOf({ version: "0.0.2" }));
  const r = release(p.root, "manifest", CURRENT, "--notes", "n");
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual((await readdir(p.releases)).sort(), ["0.0.2", CURRENT, "WebBoard.apk", "WebBoard_amd64.deb", "android.json", "latest.json"].sort());
  assert.deepEqual(await readFile(p.copy), GOOD_APK);
  assert.deepEqual(await readFile(p.info), info);
});

const LATEST = JSON.stringify({ version: CURRENT });
const offering = (o = {}) => ({ status: 200, body: JSON.stringify({ version: CURRENT, versionCode: VERSION_CODE, size: GOOD_APK.length, sha256: sha256(GOOD_APK), ...o }) });

async function publishedWithAndroid() {
  const p = await withApk(await published());
  const r = release(p.root, "android", CURRENT);
  assert.equal(r.status, 0, r.stderr);
  return p;
}

/** Runs check without and with a version: a deploy of either kind uploads the whole folder. */
async function checkBoth(p, android, judge) {
  const server = await live(200, LATEST, android);
  try {
    for (const args of [[], [CURRENT]]) judge(await releaseAsync(p.root, "check", ...args, "--live", server.url), server.url.replace("latest.json", "android.json"));
  } finally {
    await server.close();
  }
}

const passesWith = (...parts) => (r, url) => {
  assert.equal(r.status, 0, r.stderr);
  parts.map((p) => p.replace("<url>", url)).forEach((p) => assert.ok(r.stdout.includes(p), `stdout lacks ${JSON.stringify(p)}:\n${r.stdout}`));
};

test("check passes with the live Android download, an older one or none there, and lists its files", async () => {
  const p = await publishedWithAndroid();
  const files = "  /releases/WebBoard_amd64.deb\n  /releases/WebBoard.apk\n  /releases/android.json\n";
  const held = `release: ${p.info} offers Android ${CURRENT} (version code ${VERSION_CODE})`;
  await checkBoth(p, offering(), passesWith(`${held}, the same as <url>\n`, files));
  await checkBoth(p, offering({ versionCode: VERSION_CODE - 1, sha256: sha256("old") }), passesWith(`${held}, in place of Android ${CURRENT} (version code ${VERSION_CODE - 1}) at <url>\n`, files));
  await checkBoth(p, undefined, passesWith(`${held}, the first at <url>\n`, files));
});

test("check refuses a deploy that would take the Android download offline or put an older one in its place", async () => {
  const none = await published();
  await checkBoth(none, offering(), (r, url) => failsWith(r, `${url} offers Android ${CURRENT} (version code ${VERSION_CODE}), but ${join(none.releases, "android.json")} is missing`, "would take the Android download offline"));
  const p = await publishedWithAndroid();
  await checkBoth(p, offering({ version: NEXT, versionCode: VERSION_CODE + 100 }), (r, url) => failsWith(r, `offers Android ${CURRENT} (version code ${VERSION_CODE}), but ${url} offers Android ${NEXT} (version code ${VERSION_CODE + 100})`));
  await checkBoth(p, offering({ sha256: sha256("another build") }), (r) => failsWith(r, "but not the same file", "raise webboard.build"));
});

test("check refuses an android.json without the file it names, and a WebBoard.apk without android.json", async () => {
  const p = await publishedWithAndroid();
  const refused = (...parts) => failsWith(release(p.root, "check", CURRENT, "--live", "http://127.0.0.1:1/releases/latest.json"), ...parts);
  const again = `run node scripts/release.mjs android ${CURRENT} again`;
  const changed = Buffer.from(GOOD_APK);
  changed[0] ^= 1;
  await writeFile(p.copy, changed);
  refused(`${p.copy} is ${GOOD_APK.length} bytes with SHA-256 ${sha256(changed)}`, sha256(GOOD_APK), again);
  await writeFile(p.copy, GOOD_APK);
  await writeFile(p.info, JSON.stringify({ ...JSON.parse(await readFile(p.info, "utf8")), size: 1 }));
  refused(`but ${p.info} names 1 bytes`, again);
  await rm(p.copy);
  refused(`${p.copy} is missing, but ${p.info} offers it`, again);
  await rm(p.info);
  await writeFile(p.copy, GOOD_APK);
  refused(`${p.copy} has no android.json beside it`);
});

test("check fails loudly when the live android.json cannot be read or names no version code", async () => {
  const p = await published();
  await checkBoth(p, { status: 500, body: "" }, (r, url) => failsWith(r, `${url} answered 500, not 200 or 404`, "take the Android download offline"));
  await checkBoth(p, { status: 200, body: "<!doctype html>" }, (r, url) => failsWith(r, `${url} is not JSON`));
  await checkBoth(p, { status: 200, body: LATEST }, (r, url) => failsWith(r, `${url} carries no version code: none`));
  const dropped = await dropping();
  try {
    failsWith(await releaseAsync(p.root, "check", CURRENT, "--live", dropped.url), `could not read ${dropped.url.replace("latest.json", "android.json")}: `);
    assert.deepEqual(dropped.requests, ["/releases/android.json"]);
  } finally {
    await dropped.close();
  }
});

const LATER = `${MAJOR}.${MINOR}.${PATCH + 2}`;

async function nextBuild(p, version, o = {}) {
  const from = JSON.parse(await readFile(join(p.root, "package.json"), "utf8")).version;
  await Promise.all(
    VERSION_FILES.map(async (rel) => {
      const file = join(p.root, rel);
      await writeFile(file, (await readFile(file, "utf8")).replaceAll(from, version));
    }),
  );
  await Promise.all([MAC, DEB, NSIS].map((dir) => rm(join(p.root, dir), { recursive: true, force: true })));
  await mkdir(join(p.root, MAC), { recursive: true });
  await mkdir(join(p.root, DEB), { recursive: true });
  const stage = join(p.root, `stage-${version}`);
  await appTree(stage, version, o.commit);
  const tarball = join(p.root, MAC, `WebBoard_${version}_aarch64.app.tar.gz`);
  await tarOf(tarball, stage, ["WebBoard.app"]);
  const deb = join(p.root, DEB, `WebBoard_${version}_amd64.deb`);
  await writeFile(deb, debOf({ ...o, version }));
  sign(KEY, tarball);
  sign(KEY, deb);
  return { ...p, tarball, deb };
}

const succeeds = (r) => {
  assert.equal(r.status, 0, r.stderr);
  return r.stdout;
};

const publish = (p, version) => succeeds(release(p.root, "manifest", version, "--notes", `notes of ${version}`));
const codeOf = (version) => {
  const [major, minor, patch] = version.split(".").map(Number);
  return (major * 1_000_000 + minor * 1000 + patch) * 100 + 1;
};

async function twoVersions() {
  const p = await withInstaller(await project());
  publish(p, CURRENT);
  const first = await readFile(join(p.releases, "latest.json"));
  const q = await nextBuild(p, NEXT);
  const said = publish(q, NEXT);
  return { ...q, first, said };
}

const contents = async (p, ...rels) => Promise.all(rels.map((rel) => readFile(join(p.releases, rel))));

test("withdraw puts the kept version back into latest.json and the first install, byte for byte, and check accepts it", async () => {
  const p = await twoVersions();
  assert.ok(p.said.includes(`  withdraw ${NEXT} would offer ${CURRENT} again\n`), p.said);
  const said = succeeds(release(p.root, "withdraw", NEXT));
  assert.ok(said.includes(`${NEXT} is withdrawn in this checkout and cannot be published again`), said);
  assert.ok(said.includes(`an app that already has ${NEXT} keeps it`), said);
  const [latest, first, versioned] = await contents(p, "latest.json", "WebBoard_amd64.deb", `${CURRENT}/${DEB_NAME}`);
  assert.deepEqual(latest, p.first);
  assert.deepEqual(first, versioned);
  for (const args of [["check"], ["check", CURRENT]]) {
    const server = await live(200, JSON.stringify({ version: NEXT }));
    try {
      const out = succeeds(await releaseAsync(p.root, ...args, "--live", server.url));
      if (args.length === 1) assert.ok(out.includes(`offers ${CURRENT}, in place of ${NEXT}, withdrawn here, at ${server.url}`), out);
    } finally {
      await server.close();
    }
  }
  const { r } = await deployed(p);
  succeeds(r);
});

test("a withdrawn version is refused by check, manifest and android, until a higher one is made", async () => {
  const p = await withApk(await twoVersions(), { versionName: NEXT, versionCode: codeOf(NEXT) });
  succeeds(release(p.root, "withdraw", NEXT));
  failsWith(release(p.root, "check", NEXT, "--live", NOWHERE), `${NEXT} was withdrawn`, "publish a version above");
  failsWith(release(p.root, "manifest", NEXT, "--notes", "n"), `${NEXT} was withdrawn and cannot be published again`);
  failsWith(release(p.root, "android", NEXT), `${NEXT} was withdrawn and cannot be published again`);
  failsWith(release(p.root, "withdraw", NEXT), `no list in ${p.releases} offers ${NEXT}`);
  const q = await nextBuild(p, LATER);
  const said = publish(q, LATER);
  assert.ok(said.includes(`  withdraw ${LATER} would offer ${CURRENT} again\n`), said);
  assert.ok(said.includes(`kept ${LATER}, ${CURRENT}; removed ${NEXT}`), said);
  failsWith(release(p.root, "check", NEXT, "--live", NOWHERE), `${NEXT} was withdrawn`);
  const server = await live(404, "");
  try {
    succeeds(await releaseAsync(p.root, "check", LATER, "--live", server.url));
  } finally {
    await server.close();
  }
  succeeds(release(p.root, "withdraw", LATER));
  assert.deepEqual((await contents(p, "latest.json"))[0], p.first);
  assert.deepEqual(JSON.parse((await contents(p, "withdrawn.json"))[0]), { versions: [NEXT, LATER] });
});

test("withdraw refuses, and changes nothing, when the version before is gone, incomplete or does not verify", async () => {
  const refused = async (spoil, ...parts) => {
    const p = await twoVersions();
    await spoil(p);
    const before = await contents(p, "latest.json", "WebBoard_amd64.deb");
    failsWith(release(p.root, "withdraw", NEXT), ...parts);
    assert.deepEqual(await contents(p, "latest.json", "WebBoard_amd64.deb"), before);
    assert.equal(existsSync(join(p.releases, "withdrawn.json")), false);
  };
  await refused((p) => rm(join(p.releases, CURRENT), { recursive: true }), `keeps no version before ${NEXT}`);
  await refused((p) => rm(join(p.releases, CURRENT, "latest.json")), join(CURRENT, "latest.json"), "is missing");
  await refused((p) => rm(join(p.releases, CURRENT, SETUP_NAME)), SETUP_NAME, "is missing");
  for (const name of [TARBALL, DEB_NAME, SETUP_NAME]) {
    await refused((p) => writeFile(join(p.releases, CURRENT, name), "damaged"), "is not a signature of", name, `publish a version above ${NEXT}`);
  }
  await refused(async (p) => {
    const file = join(p.releases, CURRENT, "latest.json");
    const latest = JSON.parse(await readFile(file, "utf8"));
    await writeFile(file, JSON.stringify({ ...latest, version: "0.0.1" }));
  }, `offers 0.0.1, not ${CURRENT}`);
});

test("manifest says when there is no way back, and withdraw then refuses", async () => {
  const p = await project();
  const said = publish(p, CURRENT);
  assert.ok(said.includes(`  no way back: no version before it is kept, so withdraw ${CURRENT} would refuse\n`), said);
  failsWith(release(p.root, "withdraw", CURRENT), `keeps no version before ${CURRENT}`);
  failsWith(release(p.root, "withdraw", "0.0.1"), "offers 0.0.1", `offers ${CURRENT}`);
  failsWith(release(p.root, "withdraw"), "usage: node scripts/release.mjs withdraw");
  failsWith(release(p.root, "withdraw", CURRENT, "--notes", "n"), "usage: node scripts/release.mjs withdraw");
});

async function twoAndroids() {
  const p = await withApk(await project());
  publish(p, CURRENT);
  succeeds(release(p.root, "android", CURRENT));
  const firstInfo = await readFile(p.info);
  const q = await withApk(await nextBuild(p, NEXT), { versionName: NEXT, versionCode: codeOf(NEXT), apk: apkOf([{ id: V3, key: EC }]) });
  publish(q, NEXT);
  succeeds(release(q.root, "android", NEXT));
  return { ...q, firstInfo };
}

test("withdraw puts the Android app before back too, and check lets that deploy replace the withdrawn one", async () => {
  const p = await twoAndroids();
  const offer = await readFile(p.info, "utf8");
  const said = succeeds(release(p.root, "withdraw", NEXT));
  assert.ok(said.includes(`offers Android ${CURRENT} (version code ${VERSION_CODE}) again`), said);
  assert.deepEqual(await readFile(p.info), p.firstInfo);
  assert.deepEqual(await readFile(p.copy), GOOD_APK);
  const server = await live(200, JSON.stringify({ version: NEXT }), { status: 200, body: offer });
  try {
    const out = succeeds(await releaseAsync(p.root, "check", "--live", server.url));
    assert.ok(out.includes(`in place of Android ${NEXT} (version code ${codeOf(NEXT)}), withdrawn here, at`), out);
  } finally {
    await server.close();
  }
});

test("withdraw changes neither list when the Android app before is missing, damaged or signed with another certificate", async () => {
  const refused = async (spoil, ...parts) => {
    const p = await twoAndroids();
    await spoil(join(p.releases, "android"));
    const before = await contents(p, "latest.json", "android.json", "WebBoard.apk");
    failsWith(release(p.root, "withdraw", NEXT), ...parts);
    assert.deepEqual(await contents(p, "latest.json", "android.json", "WebBoard.apk"), before);
  };
  await refused((dir) => rm(dir, { recursive: true }), `no Android version before ${NEXT} is kept`);
  await refused((dir) => rm(join(dir, "WebBoard.apk")), "WebBoard.apk is missing");
  await refused((dir) => writeFile(join(dir, "WebBoard.apk"), "damaged"), "7 bytes");
  await refused(async (dir) => {
    const other = apkOf([{ id: V2, key: RSA }]);
    await writeFile(join(dir, "WebBoard.apk"), other);
    const info = JSON.parse(await readFile(join(dir, "android.json"), "utf8"));
    await writeFile(join(dir, "android.json"), JSON.stringify({ ...info, size: other.length, sha256: sha256(other) }));
  }, "was signed with the certificate");
});

test("a second Android build of one version keeps the app of the version before", async () => {
  const p = await twoAndroids();
  const q = await withApk(p, { versionName: NEXT, versionCode: codeOf(NEXT) + 1, build: 2 });
  succeeds(release(q.root, "android", NEXT));
  succeeds(release(q.root, "withdraw", NEXT));
  assert.deepEqual(await readFile(p.info), p.firstInfo);
});

test("withdraw leaves an Android app of another version alone, and check refuses an unreadable withdrawn.json", async () => {
  const p = await withApk(await project());
  publish(p, CURRENT);
  succeeds(release(p.root, "android", CURRENT));
  publish(await nextBuild(p, NEXT), NEXT);
  const said = succeeds(release(p.root, "withdraw", NEXT));
  assert.ok(said.includes(`${p.info} still offers ${CURRENT}`), said);
  assert.deepEqual(await readFile(p.copy), GOOD_APK);
  await writeFile(join(p.releases, "withdrawn.json"), "{}");
  failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), "withdrawn.json names no list of versions");
  await writeFile(join(p.releases, "withdrawn.json"), JSON.stringify({ versions: [CURRENT] }));
  failsWith(release(p.root, "check", CURRENT, "--live", NOWHERE), `offers ${CURRENT}, which was withdrawn`);
});

function mixed() {
  let seed = 7;
  const random = (n) => {
    seed = (seed * 48271) % 2147483647;
    return seed % n;
  };
  const bytes = [];
  while (bytes.length < 60_000) {
    const kind = random(4);
    const length = 2 + random(300);
    if (kind === 0) for (let i = 0; i < length % 6; i += 1) bytes.push(random(256));
    else if (kind === 1) bytes.push(...Array(length).fill(random(256)));
    else {
      const from = bytes.length < 400 ? 0 : random(bytes.length - 301);
      bytes.push(...bytes.slice(from, from + length));
      if (kind === 3) bytes.push(random(256), ...bytes.slice(from + length, from + length + 9));
    }
  }
  return Buffer.from(bytes);
}

const PACKED_BY_XZ =
  "XQAAAAQAd2/e9t7PbkkYxvLWCPP+K2kpvQSmyfrteTdivl+u+Uu/LSnbGF0+xrLsFUPWZU5IIeUkS636fYVJzMtFk0p81awT9k9PdRFwJmWtuH2eOgoTwcF90zuzwMfgjQ9N7SzOPW4zuWHVczBdTVKK5b18MDgJ" +
  "/Pz5aBkkDQHQpTvQFqKbGDDZiJzjI4tzBEJk45jPCoLgXXJJTvOONVvGwavEQv+Eg7SSbdZFNCdBzO4HJwweBZOTP7ynfthFN9SrNbM9aQ4Ct1pLz7+m5XMH3iLlDEKgIB3jaXKujPn+waX4KqJJEkueFL4kc7sQ" +
  "nE/KzqOBAzMJ4ahGVUDJ4gvIrLEQSkTtt8wR6tVBJyKF7C/JU3htZ1Ll7eh76aXPE936nNE6g7JuUy1bzLPZY1mASttPA/QBEmAU/BbQw1Oiyn+/lM+FDEwyWEHBeZnaQjJwF6gAIHC+45M2q/NcPc/FEwRtOWlU" +
  "ZCSZb4vhISN1purJ7ig+6K7rDzHnvQZpqXCbkSi647OYFurIJCegaF9VbwNP89blYSCkK2J1XyblgBb68+tsWdeeMGy4A5nlNguePeuh5outgMXKJVKRXrCCSSbP4m6czqCSrrIfEEnlRLMQ9j1qFTMCF+J3GzS4" +
  "PpDQ7S2PjePFbCTx5iNp2BIa4bsrj9BICfpp3DVire2rE18M1eg8rt3E7d+vPUq5bo1yUFoeaNs4BiLPg37bJKlxlrie8VgXqej9rOoQhUQ1uuyHOi1iWLeUCBZliQhcwm4fDxBOL+KFKQeGpMmwuT77pLJwRjm2" +
  "9Cpf6l8kuF3U5RKv0c8Vgv6CyhLZ3iYeZvb+kgsNHjCMbD5LkrxMFujFGhbj+jrEIK/2bYyM4IwbHIvs1crglu+Jf5nOPPrHZBu2g4yJHCYuHYPUWCoAw8FIp/UMECFa+32BTurqTANWvSQoSgcDkJvT+U7JpUba" +
  "tUYX2LJQZlQ6C4jmwnzL9HMhZzvQczizZXPmXHtPRG2K9cQSkYQ+ZLA+b8gn+y8gKa+EsSqRQs2jhAIUBLXnD8aGsK9Gu583wNxb3R6eMuFdo82RmLoqhBr05rE+iWuGBDShQg2vgrf9rj+kYaAHuSnwUEeGjWY+" +
  "lC4aQxBLNJNM9inTjvqTGDgPw9/HlydRu85Wsqs46iNEz7bcY73zLcpkzEuWoQPLdLd0ruITzQqP2217pcX92xhZdoNoWA8ZFSlMvCT48EkvSTD5P9/MSz19k9cnR+hwbaewvhx0YagPMOFi2zlCJceHj+QnvsL1" +
  "OFsvLrDoQ+72veu8xKNw19Y4UANtay9zT0iGJCbV18PXHNWf4Jt9Zqqi75R4n2Fckn5xbeA8VL863o11WSQBLc24z9RUI1aalnNEnbZGJQxdH9zpMsP5zbrxvLecWtiUB9jXnclYh3AlOoLhYFX6XPRJbiSAPZ5u" +
  "pxpgeRGBPtgI6z0qVZUsCbM7r2gS36S9WBFmmpl28NDR3MPcv4HaChCKSn8vWVmtrxWALn6X42FsOwNl/KwKZZ0UMn61Q0Ywnxt/FuasyQuDllDvD/vq51WwTtrXjb/vQaF9F0AjEYfCTPcgY+jEBRUyYAOLXqhY" +
  "ECZX1g3li1zpn80tfnLp+g/i9bH+qI6emXYSkFftNkvEN3zdwJ26+p2sWF6T5HAHT6pLlIueUymKRp7RZHVmnBZFwcwrjq6Yq3ND9eM7lSnPaulbADP98NBUhUCP7SNpEsiEC3vAowDLwYFdrYyDFmrANlriEJmP" +
  "HjYcuL6PSd1zojITFD+DTKiFyHZH9ViQmPLl7Yjqrb7NdUDDM6MIF5NB4Sors8wGgylEwnRSe1/mXuKHhGzixdMfMp/51Qb3ZVS815ktXCdACXsj/3PYBw18sNIUEOqiCwdAHulJE+du9f3b4qWghZBeGkQWR1mg" +
  "Ff4j76aRsz9BTVbQ4XCo8IGRKTAdiqcplVhxGW54fVuQrR5NVSdIZr6RKkei+S8dSpX+sjmhGJnMwDD1rtpQx4gGsVfXS+ra0db7+WCjc7ItfTp7ugH/HE4guHETZZVkypHg//vNuGbuJ6flrklU8UgVuONe29zY" +
  "ae46bM4NxHNI1GynKQNTXuoyqSdf9CYQbZUuJDwsi+rd6ZdvcH1DBSQ6BRke1pXYKOHGxQ5If0ytQkNPsGT3VYEUk9T3UXP3N0a8sfAjWYYl3r//R0usBfNQIgrqrZXPSULs79ega6dNlD/FMWkKEonKZZlCbgvz" +
  "svCDsfV0nHpPnsLg4U4gSv7seOSBmtbvK6x7lXu6D3thOhRa6SEsvSHjdlSTBSr27iOCXcarBOoVeDJK3k9d4jMD1SL9JdM6OyAaPN9zcAixhjiDo9Atc8PlICENfdvre1pfpugQbez9qmM2g/P77PXSKVBGiF9u" +
  "DpnUEDEYkT6Fg/zjqgPj63w/Mx8Jfh8oHinGKA38i1Gmhi4AS1Ssyfuy6DYkZbO4rAA1RYG7EJqVbV/Gc7bQ1/dJbCvBDwin+zhL+F7BxtKBANoT4tr9E3p8s1SKdzSqOTgXLgRguGbHyr8D1MHCFeWXpohN7ULL" +
  "KWwnX5BQTIo3+lZNw7DtpToj2qTs2gIEUMJfnfFEixbr+dDPqhppIWPYvB9b2mYT7Pz91xiyifCmbvBwiDfQpJgiseNR/lF33C8X1sljut96Q22q6I+QLmRYVOURRnU0IMf5zRByFJmalP27sD2tiBvwjH5Flpha" +
  "2FI7tum6iFV9esbBELnp77wh70WEpMVdEgTjJxqJhmfITRlvbiyYJUTGCKdAIjhQ3vvw4nib7vRJIU5lUZjukvthosDIoJw1ER0T73A+ZYBz//8FX8oA";

test("unpackInstaller reads what xz packs, and refuses a cut, foreign or differently packed file", () => {
  const head = installerOf("").subarray(0, 540);
  const stream = Buffer.from(PACKED_BY_XZ, "base64");
  assert.ok(unpackInstaller(Buffer.concat([head, stream])).equals(mixed()));
  assert.equal(unpackInstaller(installerOf("plain text")).toString(), "plain text");
  assert.throws(() => unpackInstaller(Buffer.concat([head, stream.subarray(0, 900)])), { message: "its LZMA data ends too early" });
  assert.throws(() => unpackInstaller(Buffer.from("MZ something else")), { message: "it is no NSIS installer" });
  assert.throws(() => unpackInstaller(Buffer.concat([head, Buffer.from("BZh91AY")])), { message: "it is not packed with solid LZMA" });
});

test("commitIn takes one commit from a clean tree and nothing else", () => {
  const of = (text) => () => commitIn(Buffer.from(text));
  const long = "0123456789abcdef0123456789abcdef01234567";
  assert.equal(of(`a webboard-commit=${COMMIT}; b webboard-commit=${COMMIT}; c`)(), COMMIT);
  assert.equal(of(`webboard-commit=${long};`)(), long);
  assert.throws(of("nothing"), { message: "it carries no commit: it was built before builds carried one" });
  assert.throws(of(`webboard-commit=${COMMIT}; webboard-commit=${OTHER_COMMIT};`), { message: `it carries more than one commit: ${COMMIT}, ${OTHER_COMMIT}` });
  assert.throws(of(`webboard-commit=${COMMIT}-changed;`), { message: `it was built from ${COMMIT} with changes that were not committed` });
  assert.throws(of("webboard-commit=development;"), { message: "it is a development build" });
  for (const odd of ["webboard-commit=", "webboard-commit=0123;", `webboard-commit=${COMMIT}`, `webboard-commit=${COMMIT}-other;`]) assert.throws(of(odd), { message: "its commit cannot be read" });
});

test("manifest names the commit of all files and prints the git tag command without running it", async () => {
  const p = await withInstaller(await project());
  const said = publish(p, CURRENT);
  assert.ok(said.includes(`  built from ${COMMIT}\n`), said);
  assert.ok(said.endsWith(`  next: git tag v${CURRENT} ${COMMIT}\n`), said);
});

test("manifest refuses files of different commits, of a changed tree or without a commit, and writes nothing", async () => {
  const kinds = [
    [TARBALL, (commit) => project({ macCommit: commit })],
    [DEB_NAME, (commit) => project({ debCommit: commit })],
    [SETUP_NAME, async (commit) => withInstaller(await project(), { commit })],
  ];
  const cases = [
    [OTHER_COMMIT, "the files were not built from one commit", `  ${OTHER_COMMIT}  `, `  ${COMMIT}  `],
    [`${COMMIT}-changed`, `it was built from ${COMMIT} with changes that were not committed`, "commit everything and build it again"],
    [null, "it carries no commit"],
    ["development", "it is a development build"],
  ];
  for (const [name, make] of kinds) {
    for (const [commit, ...parts] of cases) {
      const p = await make(commit);
      failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), name, ...parts);
      assert.equal(existsSync(p.releases), false);
    }
  }
});

test("manifest refuses a package whose program is elsewhere, and one that is no package", async () => {
  const p = await project();
  for (const [bytes, said] of [
    [arOf([["debian-binary", Buffer.from("2.0\n")], ["data.tar.gz", tarFile("usr/bin/other", program())]]), "it holds no usr/bin/webboard"],
    [arOf([["data.tar.zst", Buffer.from("x")]]), "it holds no data.tar.gz, only data.tar.zst"],
    [Buffer.from("no package"), "it is no Debian package"],
  ]) {
    await writeFile(p.deb, bytes);
    sign(KEY, p.deb);
    failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), `the commit of ${p.deb} cannot be taken: ${said}`);
  }
});

const signedApk = (commit, name = (abi) => libraryOf(abi)) => apkOf([{ id: V3, key: EC }], ABIS.map((abi) => ({ name: name(abi), commit })));

test("android reads the commit of every library, packed or not, and refuses what manifest refuses", async () => {
  const p = await withApk(await checkout(), { apk: signedApk(OTHER_COMMIT) });
  const said = succeeds(release(p.root, "android", CURRENT));
  assert.ok(said.includes(`offers Android ${CURRENT} (version code ${VERSION_CODE}), built from ${OTHER_COMMIT}\n`), said);
  const mixedApk = apkOf([{ id: V3, key: EC }], [...ABIS.map(libraryOf), { name: libraryOf("other"), commit: OTHER_COMMIT }]);
  for (const [apk, ...parts] of [
    [signedApk(null), "it carries no commit"],
    [signedApk(`${COMMIT}-changed`), "with changes that were not committed"],
    [mixedApk, "holds programs of different commits"],
  ]) {
    await androidRefuses({ apk }, ...parts);
  }
});

test("the Android app and the desktop files of one version come from one commit, whichever is made first", async () => {
  const p = await withApk(await project(), { apk: signedApk(OTHER_COMMIT) });
  succeeds(release(p.root, "android", CURRENT));
  failsWith(release(p.root, "manifest", CURRENT, "--notes", "n"), "the files were not built from one commit", `${OTHER_COMMIT}  ${p.copy}`);
  const q = await withApk(await project(), { apk: signedApk(OTHER_COMMIT) });
  publish(q, CURRENT);
  failsWith(release(q.root, "android", CURRENT), `was built from ${OTHER_COMMIT}, but the desktop files of ${CURRENT}`, `from ${COMMIT}`);
  await withApk(q);
  succeeds(release(q.root, "android", CURRENT));
  const said = publish(q, CURRENT);
  assert.ok(said.includes(`built from ${COMMIT}, as is the Android app of this version`), said);
});

test("check and verify-live accept a release whose files carry no commit", async () => {
  const p = await published();
  const deb = debOf({ commit: null });
  const file = join(p.releases, CURRENT, DEB_NAME);
  await writeFile(file, deb);
  await writeFile(join(p.releases, "WebBoard_amd64.deb"), deb);
  sign(KEY, file);
  const list = join(p.releases, "latest.json");
  const latest = JSON.parse(await readFile(list, "utf8"));
  latest.platforms["linux-x86_64-deb"].signature = (await readFile(`${file}.sig`, "utf8")).trim();
  await writeFile(list, JSON.stringify(latest));
  await rm(`${file}.sig`);
  const server = await live(404, "");
  try {
    succeeds(await releaseAsync(p.root, "check", CURRENT, "--live", server.url));
  } finally {
    await server.close();
  }
  succeeds((await deployed(p)).r);
});

const DEPLOY = join(REPO, "scripts", "deploy.mjs");

async function withWrangler(p, code = 0) {
  const bin = join(p.root, "server", "node_modules", ".bin");
  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, "wrangler"), `#!/bin/sh\nprintf '%s in %s\\n' "$*" "$(pwd -P)" >> "${join(p.root, "wrangler.log")}"\n${code === null ? "kill -9 $$" : `exit ${code}`}\n`, { mode: 0o755 });
  return p;
}

const wranglerRuns = (p) => (existsSync(join(p.root, "wrangler.log")) ? readFileSync(join(p.root, "wrangler.log"), "utf8").split("\n").filter(Boolean) : []);

function deployAsync(root, ...args) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [DEPLOY, ...args, "--root", root], { encoding: "utf8" }, (error, stdout, stderr) => {
      if (error !== null && typeof error.code !== "number") reject(error);
      else resolve({ status: error === null ? 0 : error.code, stdout, stderr });
    });
  });
}

test("deploy runs wrangler deploy in server/ once, after the check of the live version has passed", async () => {
  const p = await withWrangler(await published());
  const place = realpathSync(join(p.root, "server"));
  const server = await live(200, JSON.stringify({ version: CURRENT }));
  try {
    const said = succeeds(await deployAsync(p.root, "--live", server.url));
    assert.deepEqual(server.requests, ["/releases/latest.json", "/releases/android.json"]);
    assert.ok(said.includes(`offers ${CURRENT}, the same as ${server.url}`), said);
    assert.ok(said.endsWith("deploy: done; now run node scripts/release.mjs verify-live\n"), said);
    succeeds(await deployAsync(p.root, CURRENT, "--live", server.url));
    assert.deepEqual(wranglerRuns(p), [`deploy in ${place}`, `deploy in ${place}`]);
  } finally {
    await server.close();
  }
});

test("deploy never reaches wrangler when the check fails, cannot read the live version or is given something else", async () => {
  const p = await withWrangler(await published());
  const server = await live(200, JSON.stringify({ version: NEXT }));
  try {
    failsWith(await deployAsync(p.root, "--live", server.url), `offers ${NEXT}`, "deploy: the release check ended with exit code 1; nothing was deployed");
  } finally {
    await server.close();
  }
  failsWith(await deployAsync(p.root, "--live", NOWHERE), "could not read", "nothing was deployed");
  failsWith(await deployAsync(p.root, NEXT, "--live", NOWHERE), `not ${NEXT}`, "nothing was deployed");
  failsWith(await deployAsync(p.root, "--dry-run"), "unexpected argument --dry-run");
  failsWith(await deployAsync(p.root, CURRENT, NEXT), `unexpected argument ${NEXT}`);
  const bare = await withWrangler(await project());
  failsWith(await deployAsync(bare.root, "--live", NOWHERE), "this checkout holds no release", "nothing was deployed");
  assert.deepEqual([...wranglerRuns(p), ...wranglerRuns(bare)], []);
});

test("deploy fails when wrangler fails, is stopped or is missing", async () => {
  const server = await live(200, JSON.stringify({ version: CURRENT }));
  try {
    const p = await withWrangler(await published(), 3);
    failsWith(await deployAsync(p.root, "--live", server.url), "wrangler deploy ended with exit code 3");
    await withWrangler(p, null);
    failsWith(await deployAsync(p.root, "--live", server.url), "wrangler deploy ended with the signal SIGKILL");
    await rm(join(p.root, "server", "node_modules"), { recursive: true });
    failsWith(await deployAsync(p.root, "--live", server.url), "wrangler deploy did not run");
  } finally {
    await server.close();
  }
});

test("npm run deploy in server/ is that command", async () => {
  const { scripts } = JSON.parse(await readFile(join(REPO, "server", "package.json"), "utf8"));
  assert.equal(scripts.deploy, "node ../scripts/deploy.mjs");
});

test("manifest stops with the difference when the .deb needs other packages than the one before, unless that is accepted", async () => {
  const p = await project();
  publish(p, CURRENT);
  const same = publish(await nextBuild(p, NEXT, { depends: "libgtk-3-0,  libwebkit2gtk-4.1-0" }), NEXT);
  assert.ok(same.includes(`  Depends of the .deb: the same as in ${join(p.releases, CURRENT, DEB_NAME)}\n`), same);
  await nextBuild(p, LATER, { depends: "libgtk-3-0, libwebkit2gtk-4.1-0 (>= 2.50), libdbus-1-3" });
  const before = await contents(p, "latest.json", "WebBoard_amd64.deb");
  failsWith(release(p.root, "manifest", LATER, "--notes", "n"), "\n  + libdbus-1-3\n  + libwebkit2gtk-4.1-0 (>= 2.50)\n  - libwebkit2gtk-4.1-0\n", "--accept-depends");
  assert.deepEqual(await contents(p, "latest.json", "WebBoard_amd64.deb"), before);
  assert.equal(existsSync(join(p.releases, LATER)), false);
  const said = succeeds(release(p.root, "manifest", LATER, "--notes", "n", "--accept-depends"));
  assert.ok(said.includes("changed and accepted: + libdbus-1-3, "), said);
});

test("manifest compares Depends with the version before a withdrawn one, and refuses when that package is missing", async () => {
  const p = await project();
  publish(p, CURRENT);
  await nextBuild(p, NEXT, { depends: null });
  failsWith(release(p.root, "manifest", NEXT, "--notes", "n"), "\n  - libgtk-3-0\n  - libwebkit2gtk-4.1-0\n");
  succeeds(release(p.root, "manifest", NEXT, "--notes", "n", "--accept-depends"));
  succeeds(release(p.root, "withdraw", NEXT));
  await nextBuild(p, LATER);
  publish(p, LATER);
  const old = join(p.releases, CURRENT, DEB_NAME);
  await rm(old);
  failsWith(release(p.root, "manifest", LATER, "--notes", "n"), `${old} is missing`, "--accept-depends");
  await writeFile(old, arOf([["control.tar.xz", Buffer.from("x")]]));
  failsWith(release(p.root, "manifest", LATER, "--notes", "n"), `the Depends of ${old} cannot be read: it holds no control.tar.gz, only control.tar.xz`);
  failsWith(release(p.root, "check", LATER, "--accept-depends"), "only manifest takes --accept-depends");
});

test("runs through a symlinked path", async () => {
  const dir = await mkdtemp(join(tmpdir(), "webboard-release-link-"));
  ROOTS.push(dir);
  const link = join(dir, "release-link.mjs");
  await symlink(TOOL, link);
  const r = run(process.execPath, [link, "check", "--root", dir]);
  failsWith(r, `${join(dir, RELEASES, "latest.json")} is missing`);
});
