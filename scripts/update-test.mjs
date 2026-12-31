import { spawnSync } from "node:child_process";
import { createReadStream, realpathSync } from "node:fs";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:https";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

import { NotYet, systemOf, until } from "./app-driver.mjs";
import { ARTIFACTS, BASE_URL, checkSignature, compareVersions, get, offered, pubkeyOf } from "./release.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const HOST = new URL(BASE_URL).hostname;
const PLATFORMS = { linux: "linux-x86_64-deb", win32: "windows-x86_64" };
const PLAN = { id: "planMesa001", name: "MESA 1.0", item: "Pour the pier and the dome footings" };
const TEXT = { install: "Install and restart", refused: "Could not install", unchecked: "Could not check for updates", unpublished: "No update is published for this platform yet", current: "Up to date" };
const REFUSED = 3;
const WAITS = Object.freeze({ page: 90, install: 300, restart: 180, stays: 20 });
const USAGE = `usage: node scripts/update-test.mjs
  released <dir>
  certificate <dir>
  patch <program> <new program> <public key file>
  update|refused --program <path> --candidate <dir> --tls <dir> --screens <dir> --from <version> --to <version> [--damaged] [--because <text>]`;

export class Refused extends Error {}

/** @param {string} released @param {string} repo */
export function candidateVersion(released, repo) {
  const order = compareVersions(repo, released);
  if (order < 0) throw new Error(`this checkout is ${repo}, below ${released}, which is online: no installed WebBoard would take it as an update`);
  if (order > 0) return repo;
  const [major, minor, patch] = released.split(".").map(Number);
  return `${major}.${minor}.${patch + 1}`;
}

/** @param {string} platform @param {string} version */
function packageName(platform, version) {
  const name = ARTIFACTS.get(platform);
  if (name === undefined) throw new Error(`a release has no file for ${platform}`);
  return name(version);
}

/** @param {string} url @param {number} ms */
async function bytesOf(url, ms) {
  const res = await get(url, "the test starts from the version online now", ms);
  if (res.status !== 200) {
    const said = ["server", "cf-mitigated", "cf-ray", "content-type"].map((name) => `${name}: ${res.headers.get(name) ?? "none"}`).join(", ");
    const body = (await res.text()).replace(/<(style|script)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim().slice(0, 400);
    throw new Error(`${url} answered ${res.status}, not 200 (${said}): ${body}`);
  }
  return Buffer.from(await res.arrayBuffer());
}

/** @param {string} dir @param {{ base?: string, root?: string }} o @returns {Promise<Record<string, string>>} */
export async function takeReleased(dir, { base = BASE_URL, root = REPO } = {}) {
  const list = `${base}/latest.json`;
  const latest = offered((await bytesOf(list, 20_000)).toString("utf8"), list);
  const pubkey = await pubkeyOf(root);
  const online = Object.values(PLATFORMS).filter((p) => latest.platforms?.[p] !== undefined);
  if (!online.includes(PLATFORMS.linux)) throw new Error(`${list} offers no ${PLATFORMS.linux}`);
  await mkdir(dir, { recursive: true });
  for (const platform of online) {
    const name = packageName(platform, latest.version);
    const file = join(dir, name);
    await writeFile(file, await bytesOf(`${base}/${latest.version}/${name}`, 300_000));
    await checkSignature(latest.platforms[platform].signature, `the ${platform} signature in ${list}`, file, pubkey, "the release online is not the one the owner signed");
  }
  const { version: repo } = JSON.parse(await readFile(join(root, "package.json"), "utf8"));
  return { released: latest.version, repository: repo, candidate: candidateVersion(latest.version, repo), windows: String(online.includes(PLATFORMS.win32)) };
}

/** @param {Buffer} program @param {string} released @param {string} test both as base64 minisign public key files */
export function withKey(program, released, test) {
  const text = (key) => Buffer.from(key.trim(), "base64").toString("utf8");
  const [comment, line, ...rest] = text(released).split("\n");
  const [, other] = text(test).split("\n");
  if (other === undefined || other.length !== line.length) throw new Error("the test key is no minisign public key");
  const key = Buffer.from([comment.replace(/[^:]*$/, (id) => " update test".padEnd(id.length)), other, ...rest].join("\n")).toString("base64");
  if (key.length !== released.length) throw new Error(`the test key takes ${key.length} characters, the released one ${released.length}`);
  const patched = Buffer.from(program);
  let at = patched.indexOf(released);
  if (at === -1) throw new Error("the program does not hold the public key of tauri.conf.json, so it cannot be given another one");
  while (at !== -1) {
    patched.write(key, at, "latin1");
    at = patched.indexOf(released, at);
  }
  return { patched, key };
}

const CERTIFICATES = `[req]
distinguished_name = $ENV::HOLDER
prompt = no
[ca]
CN = WebBoard update test, valid on this machine only
[server]
CN = ${HOST}
[authority]
basicConstraints = critical, CA:TRUE
keyUsage = critical, keyCertSign, cRLSign
subjectKeyIdentifier = hash
[host]
basicConstraints = critical, CA:FALSE
keyUsage = critical, digitalSignature
extendedKeyUsage = serverAuth
subjectAltName = DNS:${HOST}
subjectKeyIdentifier = hash
authorityKeyIdentifier = keyid
`;

/** @param {string} dir */
export async function makeCertificates(dir) {
  await mkdir(dir, { recursive: true });
  const at = (name) => join(dir, name);
  await writeFile(at("openssl.cnf"), CERTIFICATES);
  const request = (name, extensions, signedBy) => {
    const args = ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-sha256", "-days", "2", "-config", at("openssl.cnf"), "-extensions", extensions, "-keyout", at(`${name}.key`), "-out", at(`${name}.crt`), ...signedBy];
    const r = spawnSync("openssl", args, { encoding: "utf8", env: { ...process.env, HOLDER: name } });
    if (r.error !== undefined) throw r.error;
    if (r.status !== 0) throw new Error(`openssl made no ${name}.crt: ${r.stderr.trim()}`);
  };
  request("ca", "authority", []);
  request("server", "host", ["-CA", at("ca.crt"), "-CAkey", at("ca.key")]);
}

/** @param {{ candidate: string, tls: string, platform: string, version: string, damaged: boolean, port?: number }} o */
export async function serve({ candidate, tls, platform, version, damaged, port = 443 }) {
  const name = packageName(platform, version);
  const file = join(candidate, name);
  const path = `${new URL(BASE_URL).pathname}/${version}/${name}`;
  const { size } = await stat(file);
  const list = JSON.stringify({
    version,
    notes: "update test",
    pub_date: new Date().toISOString().replace(/\.\d{3}Z$/, "Z"),
    platforms: { [platform]: { url: `https://${HOST}${path}`, signature: (await readFile(`${file}.sig`, "utf8")).trim() } },
  });
  const asked = { list: 0, package: 0 };
  const server = createServer({ key: await readFile(join(tls, "server.key")), cert: await readFile(join(tls, "server.crt")) }, (req, res) => {
    console.log(`server: ${req.method} ${req.url} from ${req.headers["user-agent"]}`);
    if (req.url === `${new URL(BASE_URL).pathname}/latest.json`) {
      asked.list += 1;
      res.writeHead(200, { "content-type": "application/json", "cache-control": "no-cache" }).end(list);
    } else if (req.url === path) {
      res.writeHead(200, { "content-type": "application/octet-stream", "content-length": size });
      let sent = 0;
      const middle = Math.floor(size / 2);
      createReadStream(file)
        .on("data", (chunk) => {
          if (damaged && middle >= sent && middle < sent + chunk.length) chunk[middle - sent] ^= 0xff;
          sent += chunk.length;
          if (sent === size) asked.package += 1;
        })
        .on("error", (e) => res.destroy(e))
        .pipe(res);
    } else res.writeHead(404).end();
  });
  server.on("tlsClientError", (e) => console.log(`server: a client gave up the TLS handshake: ${e.message}`));
  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, "127.0.0.1", () => resolve(undefined));
  });
  return {
    asked,
    port: server.address().port,
    close: () => {
      server.closeAllConnections();
      return new Promise((resolve) => server.close(resolve));
    },
  };
}

const LOOK = `JSON.stringify((() => {
  const text = (q) => document.querySelector(q)?.textContent ?? null;
  return {
    version: text(".update-line .update-version"),
    status: text(".update-line .update-status"),
    button: text(".update-line button"),
    plan: text('.sidebar [data-plan="${PLAN.id}"] .entry-name'),
    item: (document.body?.textContent ?? "").includes(${JSON.stringify(PLAN.item)}),
    page: (document.body?.innerText ?? "").slice(0, 1500),
  };
})())`;

const click = (selector) => `(() => { document.querySelector(${JSON.stringify(selector)}).click(); return true; })()`;

/** @param {import("./app-driver.mjs").Page} page */
const look = async (page) => JSON.parse(await page.evaluate(LOOK));

/** @param {import("./app-driver.mjs").Page} page @param {string} version @param {number} seconds */
async function showsPlan(page, version, seconds) {
  await until(`WebBoard ${version} lists the plan ${PLAN.name}`, seconds, async () => {
    const seen = await look(page);
    if (seen.version !== null && seen.version !== `WebBoard ${version}`) throw new Error(`the page says "${seen.version}", not "WebBoard ${version}"`);
    if (seen.version === null || seen.plan !== PLAN.name) throw new NotYet(`version ${seen.version}, plan ${seen.plan}, the page reads:\n${seen.page}`);
  });
  await page.evaluate(click(`.sidebar [data-plan="${PLAN.id}"] .entry-open`));
  await until(`the plan ${PLAN.name} shows "${PLAN.item}"`, seconds, async () => {
    const seen = await look(page);
    if (!seen.item) throw new NotYet(`the page reads:\n${seen.page}`);
  });
  console.log(`WebBoard ${version} shows the plan ${PLAN.name} with its item "${PLAN.item}"`);
}

/** @param {import("./app-driver.mjs").Page} page @param {string} wanted @param {number} seconds */
async function status(page, wanted, seconds) {
  await until(`the sidebar says "${wanted}"`, seconds, async () => {
    const seen = await look(page);
    if (seen.status?.startsWith(wanted)) return;
    if ([TEXT.unchecked, TEXT.unpublished, TEXT.current].some((t) => seen.status?.startsWith(t))) throw new Error(`the sidebar says "${seen.status}", not "${wanted}"`);
    throw new NotYet(`it says "${seen.status}"`);
  });
  console.log(`the sidebar says "${wanted}"`);
}

/** @param {import("./app-driver.mjs").System} system */
async function stopAll(system) {
  (await system.processes()).forEach((pid) => system.stop(pid));
  await until("WebBoard has ended", 30, async () => {
    const left = await system.processes();
    if (left.length > 0) throw new NotYet(`still running: ${left.join(", ")}`);
  });
}

/** @param {import("./app-driver.mjs").System} system @param {() => Promise<void>} work */
async function andStop(system, work) {
  try {
    await work();
  } catch (e) {
    await stopAll(system).catch((e2) => console.log(`WebBoard could not be stopped after the failure: ${e2.message}`));
    throw e;
  }
  await stopAll(system);
}

/** @param {import("./app-driver.mjs").System} system @param {(name: string, page: import("./app-driver.mjs").Page) => Promise<void>} shoot @param {string} name @param {(page: import("./app-driver.mjs").Page) => Promise<void>} use */
async function withApp(system, shoot, name, use) {
  const page = await system.launch();
  try {
    await use(page);
  } catch (e) {
    if ((await system.processes()).length > 0) await shoot(`${name}-failed`, page).catch((e2) => console.log(`no picture of the failure: ${e2.message}`));
    throw e;
  } finally {
    await page.detach();
  }
}

/** @param {{ system: import("./app-driver.mjs").System, asked: { list: number, package: number }, from: string, to: string, shoot(name: string, page: import("./app-driver.mjs").Page): Promise<void>, waits?: { page: number, install: number, restart: number, stays: number } }} o */
export async function update({ system, asked, from, to, shoot, waits = WAITS }) {
  const before = await system.installed();
  if (before !== from) throw new Error(`${before} is installed, not ${from}`);
  await andStop(system, async () => {
    let old = [];
    await withApp(system, shoot, "before", async (page) => {
      old = await system.processes();
      if (old.length !== 1) throw new Error(`expected one running WebBoard, found ${old.length}`);
      await showsPlan(page, from, waits.page);
      await status(page, `WebBoard ${to} is available`, waits.page);
      await shoot("offered", page);
      const { button } = await look(page);
      if (button !== TEXT.install) throw new Error(`the button beside the update says "${button}", not "${TEXT.install}"`);
      await page.evaluate(click(".update-line button"));
      console.log(`clicked "${TEXT.install}"`);
      let last = "";
      await until(`WebBoard ${from} installs ${to} and ends`, waits.install, async () => {
        const running = await system.processes();
        if (!running.includes(old[0])) return;
        const seen = await look(page).catch((e) => {
          throw new NotYet(`it runs, but its page does not answer: ${e.message}`);
        });
        const line = seen.status ?? seen.page;
        if (line !== last) console.log(`the page says "${line}"`);
        last = line;
        if (seen.status?.startsWith(TEXT.refused)) throw asked.package > 0 ? new Refused(seen.status) : new Error(`${seen.status} (the package was never fetched from this machine)`);
        throw new NotYet(`the page says "${line}"`);
      });
    });
    if (asked.list === 0 || asked.package === 0) throw new Error(`the list was fetched ${asked.list} times and the package ${asked.package} times from this machine`);
    const fresh = await until("WebBoard starts again by itself", waits.restart, async () => {
      const [pid] = (await system.processes()).filter((id) => !old.includes(id));
      if (pid === undefined) throw new NotYet(`no WebBoard is running; installed is ${await system.installed().catch((e) => e.message)}`);
      return pid;
    });
    await until(`process ${fresh}, which started by itself, shows its window`, waits.page, async () => {
      if (!(await system.processes()).includes(fresh)) throw new Error(`process ${fresh} started by itself, but ended before it had a window`);
      if ((await system.titleOf(fresh)) === "") throw new NotYet("its window is missing");
    });
    await sleep(waits.stays * 1000);
    const running = await system.processes();
    if (running.length !== 1 || running[0] !== fresh) throw new Error(`process ${fresh} started by itself, but ${waits.stays} s later the running ones are: ${running.join(", ") || "none"}`);
    const title = await system.titleOf(fresh);
    if (title !== "WebBoard") throw new Error(`process ${fresh} started by itself, but its window is ${title === "" ? "missing" : `"${title}"`}`);
    const now = await system.installed();
    if (now !== to) throw new Error(`${now} is installed after the update, not ${to}`);
    console.log(`${to} is installed, started by itself as process ${fresh} and has its window ${waits.stays} s later`);
    await stopAll(system);
    await withApp(system, shoot, "after", async (page) => {
      await showsPlan(page, to, waits.page);
      await status(page, TEXT.current, waits.page);
      await shoot("updated", page);
    });
  });
}

/** @param {{ system: import("./app-driver.mjs").System, from: string, shoot(name: string, page: import("./app-driver.mjs").Page): Promise<void>, because: string, attempt(): { status: number | null, output: string }, waits?: { page: number } }} o */
export async function refused({ system, from, shoot, because, attempt, waits = WAITS }) {
  const { status: code, output } = attempt();
  if (code !== REFUSED) throw new Error(`the update command ended with ${code}, not ${REFUSED}: WebBoard did not refuse the package`);
  if (!output.includes(because)) throw new Error(`WebBoard refused the package, but not because "${because}"`);
  const still = await system.installed();
  if (still !== from) throw new Error(`${still} is installed after the refusal, not ${from}`);
  await andStop(system, () => withApp(system, shoot, "refused", (page) => showsPlan(page, from, waits.page)));
  console.log(`the same command that has to pass for a good package ended with ${code}: "${because}"; ${from} is still installed and works`);
}

/** @param {string[]} argv */
async function main(argv) {
  const { positionals, values } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      ...Object.fromEntries(["program", "candidate", "tls", "screens", "from", "to", "because"].map((n) => [n, { type: "string" }])),
      damaged: { type: "boolean", default: false },
    },
  });
  const [command, ...paths] = positionals;
  const need = (name) => values[name] ?? fail(`--${name} is missing`);
  const fail = (why) => {
    throw new Error(`${why}\n${USAGE}`);
  };
  if (command === "released" && paths.length === 1) {
    const found = await takeReleased(paths[0]);
    Object.entries(found).forEach(([name, value]) => console.log(`${name}=${value}`));
  } else if (command === "certificate" && paths.length === 1) await makeCertificates(paths[0]);
  else if (command === "patch" && paths.length === 3) {
    const { plugins } = JSON.parse(await readFile(join(REPO, "src-tauri", "tauri.conf.json"), "utf8"));
    const { patched, key } = withKey(await readFile(paths[0]), plugins.updater.pubkey, await readFile(paths[2], "utf8"));
    await writeFile(paths[1], patched);
    console.log(`${paths[1]} is ${paths[0]} with the public key ${key}`);
  } else if ((command === "update" || command === "refused") && paths.length === 0) {
    const system = systemOf(need("program"));
    const [from, to, screens] = [need("from"), need("to"), need("screens")];
    await mkdir(screens, { recursive: true });
    const shoot = async (name, page) => writeFile(join(screens, `${name}.png`), await page.screenshot());
    if (command === "refused") {
      const attempt = () => {
        const again = argv.filter((a, i) => a !== "refused" && a !== "--because" && argv[i - 1] !== "--because");
        const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "update", ...again], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
        if (r.error !== undefined) throw r.error;
        process.stdout.write(r.stdout);
        process.stdout.write(r.stderr);
        return { status: r.status, output: r.stderr };
      };
      await refused({ system, from, shoot, because: need("because"), attempt });
      return;
    }
    const server = await serve({ candidate: need("candidate"), tls: need("tls"), platform: PLATFORMS[process.platform], version: to, damaged: values.damaged });
    try {
      await update({ system, asked: server.asked, from, to, shoot });
    } finally {
      await server.close();
    }
  } else fail(command === undefined ? "a command is missing" : `${argv.join(" ")} is not understood`);
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await main(process.argv.slice(2)).then(
    () => process.exit(0),
    (e) => {
      console.error(`update-test: ${e instanceof Refused ? e.message : e instanceof Error ? e.stack : e}`);
      process.exit(e instanceof Refused ? REFUSED : 1);
    },
  );
}
