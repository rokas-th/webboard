import { after, test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import { get as getSecurely } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { DevTools, NotYet, until, WebDriver } from "./app-driver.mjs";
import { devtoolsUrl, findShell, stopChild } from "./layout-probe.mjs";
import { buildFixtures } from "./layout-fixtures.mjs";
import { candidateVersion, makeCertificates, Refused, refused, serve, takeReleased, update, withKey } from "./update-test.mjs";

const REPO = fileURLToPath(new URL("..", import.meta.url));
const TAURI = join(REPO, "node_modules", ".bin", "tauri");
const PLAN = "planMesa001";
const ITEM = "Pour the pier and the dome footings";
const WAITS = { page: 0.6, install: 0.3, restart: 0.1, stays: 0 };
const SCRATCH = await mkdtemp(join(tmpdir(), "webboard-update-test-"));
after(() => rm(SCRATCH, { recursive: true, force: true }));

function tauri(...args) {
  const r = spawnSync(TAURI, ["signer", ...args], { encoding: "utf8", input: "" });
  assert.equal(r.status, 0, r.stderr);
}

async function keypair(name) {
  const path = join(SCRATCH, name);
  tauri("generate", "--ci", "-p", "test", "-w", path);
  return { path, pub: (await readFile(`${path}.pub`, "utf8")).trim() };
}

const KEY = await keypair("released");
const OTHER = await keypair("other");

async function signed(key, file, content) {
  await writeFile(file, content);
  tauri("sign", "-f", key.path, "-p", "test", file);
  return (await readFile(`${file}.sig`, "utf8")).trim();
}

async function listening(server) {
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return `http://127.0.0.1:${server.address().port}`;
}

test("the candidate is this checkout's version, or the next one while that is online", () => {
  assert.equal(candidateVersion("1.1.1", "1.2.0"), "1.2.0");
  assert.equal(candidateVersion("1.1.9", "1.1.9"), "1.1.10");
  assert.throws(() => candidateVersion("1.10.0", "1.9.0"), /below 1\.10\.0/);
});

async function online(t, { signer = KEY, windows = true, status = 200 } = {}) {
  const root = await mkdtemp(join(SCRATCH, "root-"));
  await mkdir(join(root, "src-tauri"));
  await writeFile(join(root, "package.json"), JSON.stringify({ version: "1.1.1" }));
  await writeFile(join(root, "src-tauri", "tauri.conf.json"), JSON.stringify({ plugins: { updater: { pubkey: KEY.pub } } }));
  const files = new Map([["linux-x86_64-deb", "WebBoard_1.1.1_amd64.deb"], ...(windows ? [["windows-x86_64", "WebBoard_1.1.1_x64-setup.exe"]] : [])]);
  const platforms = {};
  for (const [platform, name] of files) platforms[platform] = { url: `https://webboard.rokass.org/releases/1.1.1/${name}`, signature: await signed(signer, join(root, name), `the bytes of ${name}`) };
  const server = createServer(async (req, res) => {
    if (req.url === "/latest.json") res.writeHead(status).end(JSON.stringify({ version: "1.1.1", platforms }));
    else res.end(await readFile(join(root, req.url.replace("/1.1.1/", ""))));
  });
  const base = await listening(server);
  t.after(() => server.close());
  return { base, root };
}

test("the release online is taken only with the owner's signature", async (t) => {
  const dir = join(SCRATCH, "taken");
  assert.deepEqual(await takeReleased(dir, await online(t)), { released: "1.1.1", repository: "1.1.1", candidate: "1.1.2", windows: "true" });
  assert.equal(await readFile(join(dir, "WebBoard_1.1.1_x64-setup.exe"), "utf8"), "the bytes of WebBoard_1.1.1_x64-setup.exe");
  assert.equal((await takeReleased(dir, await online(t, { windows: false }))).windows, "false");
  await assert.rejects(takeReleased(dir, await online(t, { signer: OTHER })), /was signed with key/);
  await assert.rejects(takeReleased(dir, await online(t, { status: 500 })), /answered 500/);
});

test("the copy of the program differs from it in the public key only", () => {
  const holding = (key) => Buffer.concat([Buffer.from([0, 1, 2, 0xff]), Buffer.from(key), Buffer.from("between"), Buffer.from(key), Buffer.from([0xfe, 0])]);
  const { patched, key } = withKey(holding(KEY.pub), KEY.pub, `${OTHER.pub}\n`);
  assert.ok(patched.equals(holding(key)));
  const line = (text) => Buffer.from(text, "base64").toString("utf8").split("\n")[1];
  assert.equal(line(key), line(OTHER.pub));
  assert.notEqual(line(key), line(KEY.pub));
  assert.throws(() => withKey(Buffer.from("a program"), KEY.pub, OTHER.pub), /does not hold the public key/);
  assert.throws(() => withKey(holding(KEY.pub), KEY.pub, "bm8ga2V5"), /no minisign public key/);
});

function fetchOver(port, path, ca) {
  return new Promise((resolve, reject) => {
    getSecurely({ host: "127.0.0.1", port, path, servername: "webboard.rokass.org", ca, headers: { host: "webboard.rokass.org" }, agent: false }, (res) => {
      const parts = [];
      res.on("data", (d) => parts.push(d));
      res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(parts) }));
    }).on("error", reject);
  });
}

test("the candidate is served under the real address, whole or damaged in one byte", async () => {
  const candidate = join(SCRATCH, "candidate");
  const tls = join(SCRATCH, "tls");
  await mkdir(candidate);
  await makeCertificates(tls);
  const [authority, host] = await Promise.all(["ca", "server"].map(async (n) => new X509Certificate(await readFile(join(tls, `${n}.crt`)))));
  assert.ok(authority.ca && !host.ca && host.verify(authority.publicKey) && host.issuer === authority.subject && host.subject !== host.issuer);
  assert.equal(host.checkHost("webboard.rokass.org"), "webboard.rokass.org");
  const content = Buffer.alloc(200_001, 7);
  const signature = await signed(OTHER, join(candidate, "WebBoard_1.1.2_amd64.deb"), content);
  const ca = await readFile(join(tls, "ca.crt"));
  for (const damaged of [false, true]) {
    const server = await serve({ candidate, tls, platform: "linux-x86_64-deb", version: "1.1.2", port: 0, damaged });
    try {
      await assert.rejects(fetchOver(server.port, "/releases/latest.json", undefined), /certificate/);
      const list = JSON.parse((await fetchOver(server.port, "/releases/latest.json", ca)).body);
      assert.equal(list.version, "1.1.2");
      assert.deepEqual(list.platforms, { "linux-x86_64-deb": { url: "https://webboard.rokass.org/releases/1.1.2/WebBoard_1.1.2_amd64.deb", signature } });
      const { body } = await fetchOver(server.port, new URL(list.platforms["linux-x86_64-deb"].url).pathname, ca);
      assert.equal(body.length, content.length);
      assert.equal(body.filter((b, i) => b !== content[i]).length, damaged ? 1 : 0);
      assert.equal((await fetchOver(server.port, "/releases/1.1.1/other", ca)).status, 404);
      assert.deepEqual(server.asked, { list: 1, package: 1 });
    } finally {
      await server.close();
    }
  }
});

function fakeSystem(o = {}) {
  const s = { version: "1.1.1", running: [], next: 100, asked: { list: 0, package: 0 }, status: null, clicked: 0, looks: 0, shots: [], ...o };
  const start = () => {
    s.next += 1;
    s.running = [s.next];
    s.asked.list += 1;
    s.status = s.version === "1.1.1" ? "WebBoard 1.1.2 is available" : "Up to date · checked 09:00";
  };
  const install = () => {
    s.clicked += 1;
    s.asked.package += o.elsewhere ? 0 : 1;
    if (o.refusal !== undefined) {
      s.status = `Could not install 1.1.2: ${o.refusal}`;
      return;
    }
    s.version = o.leaves ?? "1.1.2";
    s.running = [];
    if (!o.staysDown) start();
  };
  const system = {
    async launch() {
      start();
      return {
        async evaluate(expression) {
          if (expression.includes(".entry-open")) return true;
          if (expression.includes('.update-line button").click')) return install();
          return JSON.stringify({ version: `WebBoard ${s.version}`, status: s.status, button: "Install and restart", plan: s.version === "1.1.2" && o.loses ? null : "MESA 1.0", item: true, page: "the page" });
        },
        screenshot: async () => Buffer.alloc(0),
        detach: async () => undefined,
      };
    },
    processes: async () => s.running,
    titleOf: async () => {
      s.looks += 1;
      if (o.dies) s.running = [];
      return o.noWindow || s.looks <= (o.slow ?? 0) ? "" : "WebBoard";
    },
    installed: async () => s.version,
    stop: (pid) => {
      s.running = s.running.filter((p) => p !== pid);
    },
  };
  const go = () => update({ system, asked: s.asked, from: "1.1.1", to: "1.1.2", shoot: async (name) => void s.shots.push(name), waits: WAITS });
  return { s, system, go };
}

test("an update passes when the new version starts by itself and shows the plan", async () => {
  const { s, go } = fakeSystem();
  await go();
  assert.equal(s.clicked, 1);
  assert.deepEqual(s.shots, ["offered", "updated"]);
  assert.deepEqual(s.running, []);
});

test("an update passes when the window of the new version comes late", async () => {
  const { s, go } = fakeSystem({ slow: 1 });
  await go();
  assert.equal(s.looks, 3);
});

[
  ["the new version does not start", { staysDown: true }, /starts again by itself: not within/],
  ["the new version has no window", { noWindow: true }, /its window is missing/],
  ["the new version ends before it has a window", { noWindow: true, dies: true }, /ended before it had a window/],
  ["the old version is still installed", { leaves: "1.1.1" }, /1\.1\.1 is installed after the update/],
  ["the plan is gone", { loses: true }, /lists the plan MESA 1\.0: not within/],
  ["the package came from somewhere else", { elsewhere: true }, /the package 0 times/],
  ["another version is installed at the start", { version: "1.1.0" }, /1\.1\.0 is installed, not 1\.1\.1/],
].forEach(([what, o, why]) =>
  test(`an update fails when ${what}, and leaves nothing running`, async () => {
    const { s, go } = fakeSystem(o);
    await assert.rejects(go(), (e) => !(e instanceof Refused) && why.test(e.message));
    assert.deepEqual(s.running, []);
  }),
);

test("a package WebBoard does not take is a refusal, unless it never came from the test's server", async () => {
  const refusal = "The signature verification failed";
  await assert.rejects(fakeSystem({ refusal }).go(), (e) => e instanceof Refused && e.message.includes(refusal));
  await assert.rejects(fakeSystem({ refusal, elsewhere: true }).go(), (e) => !(e instanceof Refused) && /never fetched/.test(e.message));
});

test("a refusal counts only with the update's own exit code, its reason and the old version left as it was", async () => {
  const because = "The signature verification failed";
  const ask = (attempt, o) => refused({ system: fakeSystem(o).system, from: "1.1.1", shoot: async () => undefined, because, attempt: () => attempt, waits: WAITS });
  await ask({ status: 3, output: `Could not install 1.1.2: ${because}` });
  await assert.rejects(ask({ status: 0, output: "" }), /ended with 0, not 3/);
  await assert.rejects(ask({ status: 1, output: because }), /ended with 1, not 3/);
  await assert.rejects(ask({ status: 3, output: "no disk space" }), /but not because/);
  await assert.rejects(ask({ status: 3, output: because }, { version: "1.1.2" }), /1\.1\.2 is installed after the refusal/);
});

test("until stops at an error that is not a matter of waiting, and says what it last saw", async () => {
  await assert.rejects(until("a thing", 5, async () => Promise.reject(new Error("broken"))), /^Error: broken$/);
  await assert.rejects(until("a thing", 0.05, async () => Promise.reject(new NotYet("still red")), 10), /a thing: not within 0\.05 s; at the end: still red/);
});

test("the program is started and asked through WebKitWebDriver, and its errors come through", async (t) => {
  const asked = [];
  const answers = { "GET /status": { ready: true }, "POST /session": { sessionId: "s1" }, "GET /session/s1/screenshot": Buffer.from("png").toString("base64") };
  const server = createServer(async (req, res) => {
    const body = (await req.setEncoding("utf8").toArray()).join("");
    const what = `${req.method} ${req.url}`;
    asked.push([what, body === "" ? null : JSON.parse(body)]);
    if (what === "POST /session/s1/execute/sync" && body.includes("lost")) res.writeHead(500).end(JSON.stringify({ value: { error: "javascript error", message: "lost" } }));
    else res.end(JSON.stringify({ value: answers[what] ?? 42 }));
  });
  t.after(() => server.close());
  const page = await WebDriver.open(await listening(server), "/usr/bin/webboard");
  assert.equal(await page.evaluate("6 * 7"), 42);
  assert.equal((await page.screenshot()).toString(), "png");
  await assert.rejects(page.evaluate("lost()"), /javascript error: lost/);
  assert.deepEqual(asked[1], ["POST /session", { capabilities: { alwaysMatch: { "webkitgtk:browserOptions": { binary: "/usr/bin/webboard", args: [] } } } }]);
  assert.deepEqual(asked[2], ["POST /session/s1/execute/sync", { script: "return 6 * 7", args: [] }]);
});

const PAGE = `<!doctype html><meta http-equiv="content-security-policy" content="default-src 'none'; script-src 'self'"><body>
<nav class="sidebar"><ul><li data-plan="${PLAN}"><button class="entry-open"><span class="entry-name">MESA 1.0</span></button></li></ul>
<div class="update-line"><p class="update-version">WebBoard 1.1.1</p><p class="update-status amber">WebBoard 1.1.2 is available</p><button>Install and restart</button></div></nav>
<main>${ITEM}</main><script src="/page.js"></script>`;
const SCRIPT = `document.querySelector(".update-line button").addEventListener("click", () => { document.querySelector(".update-status").textContent = "Could not install 1.1.2: The signature verification failed"; });`;

test("the sidebar is read and clicked through the debugger although the page allows no foreign script", async (t) => {
  const server = createServer((req, res) => res.writeHead(200, { "content-type": req.url === "/page.js" ? "text/javascript" : "text/html" }).end(req.url === "/page.js" ? SCRIPT : PAGE));
  const address = await listening(server);
  t.after(() => server.close());
  const profile = join(SCRATCH, "profile");
  const child = spawn(await findShell(), ["--remote-debugging-port=0", `--user-data-dir=${profile}`, "--no-first-run", "--disable-gpu", address], { stdio: "ignore" });
  t.after(() => stopChild(child));
  const page = await DevTools.open(`http://${new URL(await devtoolsUrl(child, profile, () => "", () => null)).host}`);
  t.after(() => page.socket.close());
  assert.equal((await page.screenshot()).subarray(1, 4).toString(), "PNG");
  assert.equal(await page.evaluate("innerWidth"), 1440);
  await assert.rejects(page.evaluate("missing.thing"), /missing is not defined/);
  const { system } = fakeSystem();
  const real = { ...system, launch: async () => ({ ...(await system.launch()), evaluate: (e) => page.evaluate(e), screenshot: () => page.screenshot() }) };
  await assert.rejects(update({ system: real, asked: { list: 1, package: 1 }, from: "1.1.1", to: "1.1.2", shoot: async () => undefined, waits: { ...WAITS, page: 5, install: 5 } }), (e) => e instanceof Refused && e.message === "Could not install 1.1.2: The signature verification failed");
});

test("the names the test looks for are those of the page and the plan it puts into the store", async () => {
  const source = (path) => readFile(join(REPO, "src", path), "utf8");
  const [line, sidebar, text] = await Promise.all([source("ui/shell/UpdateLine.tsx"), source("ui/shell/Sidebar.tsx"), source("text/en/shell.ts")]);
  ['className="update-line"', 'className="update-version"', '"update-status"'].forEach((c) => assert.ok(line.includes(c), c));
  ['className="sidebar"', "data-plan={l.id}", 'className="entry-open"', 'className="entry-name"'].forEach((c) => assert.ok(sidebar.includes(c), c));
  ["`WebBoard ${version} is available`", '"Install and restart"', "`Could not install ${version}: ", "`Up to date · ", "`Could not check for updates: ", '"No update is published for this platform yet"'].forEach((c) => assert.ok(text.includes(c), c));
  const { docs, ipc } = buildFixtures().mesa;
  assert.equal(ipc.settings_read.names[PLAN], "MESA 1.0");
  assert.ok(Buffer.from(docs[PLAN]).includes(ITEM));
});
