import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtemp, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { ACT, Cdp, devtoolsUrl, evaluate, findShell, logFaults, MEASURE, partOf, stopChild, unexpectedAlerts } from "./layout-probe.mjs";

const page = {};

before(async () => {
  const bin = await findShell();
  page.profile = await mkdtemp(join(tmpdir(), "webboard-hit44-"));
  page.child = spawn(bin, ["--remote-debugging-port=0", `--user-data-dir=${page.profile}`, "--no-first-run", "--disable-gpu", "--force-device-scale-factor=1", "about:blank"], {
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  let startError = null;
  page.child.once("error", (e) => {
    startError = e;
  });
  page.child.stderr.on("data", (d) => {
    stderr += d.toString();
  });
  page.cdp = await Cdp.open(await devtoolsUrl(page.child, page.profile, () => stderr, () => startError));
  const { targetId } = await page.cdp.send("Target.createTarget", { url: "about:blank" });
  const { sessionId } = await page.cdp.send("Target.attachToTarget", { targetId, flatten: true });
  page.sessionId = sessionId;
  await page.cdp.send("Page.enable", {}, sessionId);
  await page.cdp.send("Emulation.setDeviceMetricsOverride", { width: 400, height: 300, deviceScaleFactor: 1, mobile: false }, sessionId);
});

after(async () => {
  if (page.cdp !== undefined) page.cdp.close();
  if (page.child !== undefined) await stopChild(page.child);
  if (page.profile !== undefined) await rm(page.profile, { recursive: true, force: true });
});

const CSS = "body { margin: 0; } button { box-sizing: border-box; padding: 0; border: 0; margin: 4px; font: 10px sans-serif; }";

async function act(body, action) {
  const { frameTree } = await page.cdp.send("Page.getFrameTree", {}, page.sessionId);
  await page.cdp.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: `<!doctype html><html><head><style>${CSS}</style></head><body>${body}</body></html>` }, page.sessionId);
  await evaluate(page.cdp, page.sessionId, ACT);
  return evaluate(page.cdp, page.sessionId, `window.__probeAct(${JSON.stringify(action)})`, true);
}

const hit44 = (body, selectors) => act(body, { hit44: selectors });
const fontMin = (body, selector, px) => act(body, { fontMin: [selector, px] });

test("paste hands the page a clipboard it can read, and fails when the page leaves it to the browser", async () => {
  const field = '<input id="f"><p id="got"></p>';
  await act(field, { count: ["#f", 1] });
  await evaluate(page.cdp, page.sessionId, 'f.addEventListener("paste", (e) => { e.preventDefault(); got.textContent = JSON.stringify(e.clipboardData.getData("text/plain")); })');
  assert.deepEqual(await evaluate(page.cdp, page.sessionId, 'window.__probeAct({ paste: ["#f", "Coat\\nAlign"] })', true), { ok: true });
  assert.equal(await evaluate(page.cdp, page.sessionId, "got.textContent"), '"Coat\\nAlign"');
  assert.match((await act(field, { paste: ["#f", "Coat"] })).fail, /^#f left the pasted text to the browser/);
  assert.equal((await act(field, { paste: ["#none", "Coat"] })).fail, "no #none input to paste into");
});

test("hit44 fails a 30 x 30 button and names its selector, text and size", async () => {
  const got = await hit44('<button class="small" style="width: 30px; height: 30px">Add</button>', [".small"]);
  assert.equal(got.fail, '.small "Add" has a hit area of 30x30 px, under 44x44');
});

test("hit44 passes a 44 x 44 button", async () => {
  assert.deepEqual(await hit44('<button class="big" style="width: 44px; height: 44px">Add</button>', [".big"]), { ok: true });
});

test("hit44 passes a 30 x 30 button whose pseudo-element extends its hit area to 44 x 44", async () => {
  const body =
    '<style>.grown { position: relative; } .grown::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<button class="grown" style="width: 30px; height: 30px">Add</button>';
  assert.deepEqual(await hit44(body, [".grown"]), { ok: true });
});

test("hit44 measures an ::after that extends the button too", async () => {
  const body =
    '<style>.grown { position: relative; } .grown::after { content: ""; position: absolute; left: -7px; top: -7px; width: 44px; height: 44px; }</style>' +
    '<button class="grown" style="width: 30px; height: 30px">Add</button>';
  assert.deepEqual(await hit44(body, [".grown"]), { ok: true });
});

test("hit44 does not count a pseudo-element that takes no pointer events", async () => {
  const body =
    '<style>.ghost { position: relative; } .ghost::before { content: ""; position: absolute; inset: -7px; pointer-events: none; }</style>' +
    '<button class="ghost" style="width: 30px; height: 30px">Add</button>';
  assert.equal((await hit44(body, [".ghost"])).fail, '.ghost "Add" has a hit area of 30x30 px, under 44x44');
});

test("hit44 ignores a hidden small button", async () => {
  const body =
    '<button class="b" style="width: 44px; height: 44px">Shown</button>' +
    '<button class="b" style="width: 30px; height: 30px; display: none">Gone</button>' +
    '<button class="b" style="width: 30px; height: 30px; visibility: hidden">Unseen</button>';
  assert.deepEqual(await hit44(body, [".b"]), { ok: true });
});

test("hit44 names the selector a small element matched and reads an icon button's label", async () => {
  const body = '<button class="big" style="width: 44px; height: 44px">Add</button><button class="icon" aria-label="Close" style="width: 28px; height: 44px"></button>';
  assert.equal((await hit44(body, [".big", ".icon"])).fail, '.icon "Close" has a hit area of 28x44 px, under 44x44');
});

test("hit44 fails a selector that matches nothing visible even when another selector matches", async () => {
  const got = await hit44('<button class="big" style="width: 44px; height: 44px">Add</button>', [".big", ".missing"]);
  assert.equal(got.fail, "no visible element matches .missing, so no hit area was measured");
});

test("hit44 measures a rendered button that collapsed to zero width instead of skipping it", async () => {
  const body = '<button class="big" style="width: 44px; height: 44px">Add</button><button class="flat" style="width: 0; height: 30px"></button>';
  assert.equal((await hit44(body, [".big", ".flat"])).fail, '.flat "" has a hit area of 0x30 px, under 44x44');
});

test("hit44 counts a pseudo-element that grows a zero-width button and fails what is still too small", async () => {
  const body =
    '<style>.flat { position: relative; display: inline-block; } .flat::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<button class="big" style="width: 44px; height: 44px">Add</button><button class="flat" aria-label="Info" style="width: 0; height: 30px"></button>';
  assert.equal((await hit44(body, [".big", ".flat"])).fail, '.flat "Info" has a hit area of 14x44 px, under 44x44');
});

test("hit44 ignores a small button under visibility: collapse", async () => {
  const body = '<button class="b" style="width: 44px; height: 44px">Shown</button><button class="b" style="width: 30px; height: 30px; visibility: collapse">Collapsed</button>';
  assert.deepEqual(await hit44(body, [".b"]), { ok: true });
});

test("hit44 does not count the part of a pseudo-element the button's own overflow clips", async () => {
  const body =
    '<style>.clipped { position: relative; overflow: hidden; } .clipped::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<button class="clipped" style="width: 30px; height: 30px">Add</button>';
  assert.equal((await hit44(body, [".clipped"])).fail, '.clipped "Add" has a hit area of 30x30 px, under 44x44');
});

test("hit44 does not count the part of a pseudo-element an ancestor's overflow clips", async () => {
  const body =
    '<style>.grown { position: relative; margin: 0; } .grown::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<div style="width: 30px; height: 30px; overflow: hidden"><button class="grown" style="width: 30px; height: 30px">Add</button></div>';
  assert.equal((await hit44(body, [".grown"])).fail, '.grown "Add" has a hit area of 30x30 px, under 44x44');
});

test("hit44 does not bridge a gap to a pseudo-element that does not touch the button", async () => {
  const body =
    '<style>.dot { position: relative; } .dot::after { content: ""; position: absolute; left: 40px; top: -7px; width: 14px; height: 44px; }</style>' +
    '<button class="dot" style="width: 30px; height: 30px">Add</button>';
  assert.equal((await hit44(body, [".dot"])).fail, '.dot "Add" has a hit area of 30x30 px, under 44x44');
});

test("hit44 refuses to measure a transformed button or pseudo-element", async () => {
  const pseudo =
    '<style>.turned { position: relative; } .turned::before { content: ""; position: absolute; inset: -7px; transform: scale(0.5); }</style>' +
    '<button class="turned" style="width: 30px; height: 30px">Add</button>';
  await assert.rejects(hit44(pseudo, [".turned"]), /hit44: ::before of button has a transform \(matrix\(0\.5, 0, 0, 0\.5, 0, 0\)\), which its computed box does not show/);
  const own =
    '<style>.scaled { position: relative; transform: scale(2); } .scaled::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<button class="scaled" style="width: 30px; height: 30px">Add</button>';
  await assert.rejects(hit44(own, [".scaled"]), /hit44: button\.scaled has a transform \(matrix\(2, 0, 0, 2, 0, 0\)\) that changes the size of button's pseudo-elements; their computed boxes do not show it/);
});

test("hit44 fails a cross of two thin pseudo-elements whose union only spans 44 x 44", async () => {
  const body =
    '<style>.cross { position: relative; } .cross::before { content: ""; position: absolute; left: -7px; top: 0; width: 44px; height: 1px; }' +
    ' .cross::after { content: ""; position: absolute; left: 0; top: -7px; width: 1px; height: 44px; }</style>' +
    '<button class="cross" style="width: 30px; height: 30px">Add</button>';
  assert.equal((await hit44(body, [".cross"])).fail, '.cross "Add" has a hit area of 30x30 px, under 44x44');
});

test("hit44 fails a 44 x 44 button an ancestor's overflow clips to 30 x 30 and names the ancestor", async () => {
  const body = '<div class="frame" style="width: 30px; height: 30px; overflow: hidden"><button class="big" style="width: 44px; height: 44px; margin: 0">Add</button></div>';
  assert.equal((await hit44(body, [".big"])).fail, '.big "Add" has a hit area of 30x30 px, under 44x44 (clipped by div.frame)');
});

test("hit44 passes a 44 x 44 button inside a larger overflow: hidden ancestor", async () => {
  const body = '<div style="width: 100px; height: 100px; overflow: hidden"><button class="big" style="width: 44px; height: 44px">Add</button></div>';
  assert.deepEqual(await hit44(body, [".big"]), { ok: true });
});

test("hit44 measures a button in a fixed box whole over an ancestor's overflow, and clipped where a transformed ancestor holds the box", async () => {
  const body = (outer) =>
    `<div class="crop" style="position: absolute; left: 0; top: 0; width: 60px; height: 30px; overflow: hidden; ${outer}"><div style="position: fixed; left: 0; top: 0"><button class="row" style="margin: 0; width: 50px; height: 44px">Row</button></div></div>`;
  assert.deepEqual(await hit44(body(""), [".row"]), { ok: true });
  assert.equal((await hit44(body("transform: translateX(0)"), [".row"])).fail, '.row "Row" has a hit area of 50x30 px, under 44x44 (clipped by div.crop)');
});

test("hit44 ignores a small button its ancestor's overflow clips away entirely", async () => {
  const body =
    '<div style="width: 100px; height: 100px; overflow: hidden"><button class="b" style="width: 44px; height: 44px">Shown</button>' +
    '<button class="b" style="display: block; margin-left: 200px; width: 30px; height: 30px">Away</button></div>';
  assert.deepEqual(await hit44(body, [".b"]), { ok: true });
});

test("hit44 refuses a pseudo-element under an ancestor that scales it", async () => {
  const body =
    '<style>.grown { position: relative; } .grown::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<div class="shrunk" style="transform: scale(0.5)"><button class="grown" style="width: 30px; height: 30px">Add</button></div>';
  await assert.rejects(hit44(body, [".grown"]), /hit44: div\.shrunk has a transform \(matrix\(0\.5, 0, 0, 0\.5, 0, 0\)\) that changes the size of button's pseudo-elements; their computed boxes do not show it/);
});

test("hit44 measures a pseudo-element under a translated ancestor and on a translated button", async () => {
  const under =
    '<style>.grown { position: relative; } .grown::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<div style="transform: translateX(10px)"><button class="grown" style="width: 30px; height: 30px">Add</button></div>';
  assert.deepEqual(await hit44(under, [".grown"]), { ok: true });
  const own =
    '<style>.grown { position: relative; transform: translate(10px, 5px); } .grown::before { content: ""; position: absolute; inset: -7px; }</style>' +
    '<button class="grown" style="width: 30px; height: 30px">Add</button>';
  assert.deepEqual(await hit44(own, [".grown"]), { ok: true });
});

test("hit44 measures a pseudo-element centred with a translate", async () => {
  const centred = (size) =>
    `<style>.centred { position: relative; } .centred::before { content: ""; position: absolute; left: 50%; top: 50%; width: ${size}px; height: ${size}px; transform: translate(-50%, -50%); }</style>` +
    '<button class="centred" style="width: 30px; height: 30px">Add</button>';
  assert.deepEqual(await hit44(centred(44), [".centred"]), { ok: true });
  assert.equal((await hit44(centred(40), [".centred"])).fail, '.centred "Add" has a hit area of 40x40 px, under 44x44');
});

test("hit44 measures a button with no pseudo-element under a scaled ancestor in screen space", async () => {
  const body = '<div style="transform: scale(0.5)"><button class="big" style="width: 44px; height: 44px">Add</button></div>';
  assert.equal((await hit44(body, [".big"])).fail, '.big "Add" has a hit area of 22x22 px, under 44x44');
});

const PAIR = '<style>.g { position: relative; margin: 0; } .g::before { content: ""; position: absolute; inset: -7px; }</style>';

test("hit44 fails two targets whose hit areas overlap, naming both and the overlap", async () => {
  const body = PAIR + '<div style="display: flex; gap: 8px; padding: 20px"><button class="g" style="width: 30px; height: 30px">One</button><button class="g" style="width: 30px; height: 30px">Two</button></div>';
  assert.equal((await hit44(body, [".g"])).fail, '.g "One" and .g "Two" have hit areas that overlap by 6x44 px');
});

test("hit44 names overlapping targets from two selectors", async () => {
  const body = PAIR + '<div style="display: flex; gap: 8px; padding: 20px"><button class="g a" style="width: 30px; height: 30px">One</button><button class="g b" style="width: 30px; height: 30px">Two</button></div>';
  assert.equal((await hit44(body, [".a", ".b"])).fail, '.a "One" and .b "Two" have hit areas that overlap by 6x44 px');
});

test("hit44 passes hit areas that only touch or overlap by half a pixel", async () => {
  const at = (gap) => PAIR + `<div style="display: flex; gap: ${gap}px; padding: 20px"><button class="g" style="width: 30px; height: 30px">One</button><button class="g" style="width: 30px; height: 30px">Two</button></div>`;
  assert.deepEqual(await hit44(at(14), [".g"]), { ok: true });
  assert.deepEqual(await hit44(at(13.5), [".g"]), { ok: true });
  assert.equal((await hit44(at(13), [".g"])).fail, '.g "One" and .g "Two" have hit areas that overlap by 1x44 px');
});

test("hit44 passes hit areas that overlap on one axis only", async () => {
  const body = PAIR + '<div style="display: flex; flex-direction: column; gap: 20px; padding: 20px"><button class="g" style="width: 30px; height: 30px">One</button><button class="g" style="width: 30px; height: 30px">Two</button></div>';
  assert.deepEqual(await hit44(body, [".g"]), { ok: true });
});

test("hit44 does not compare a target with a target inside it", async () => {
  const body = '<div class="row" style="display: flex; width: 120px; height: 60px"><button class="b" style="width: 44px; height: 44px">In</button></div>';
  assert.deepEqual(await hit44(body, [".row", ".b"]), { ok: true });
});

test("hit44 compares the whole hit area of a target that already fits, pseudo-elements included", async () => {
  const body =
    '<style>.wide { position: relative; } .wide::after { content: ""; position: absolute; top: 0; bottom: 0; left: 0; right: -20px; }</style>' +
    '<div style="display: flex; gap: 8px; padding: 20px"><button class="g wide" style="margin: 0; width: 44px; height: 44px">One</button><button class="g" style="margin: 0; width: 44px; height: 44px">Two</button></div>';
  assert.equal((await hit44(body, [".g"])).fail, '.g "One" and .g "Two" have hit areas that overlap by 12x44 px');
});

const FIELDS = "input, select, textarea";

test("fontMin passes fields at or above the size", async () => {
  const body = '<input aria-label="Name" style="font-size: 16px"><select name="pick" style="font-size: 18px"><option>a</option></select><textarea style="font-size: 16px"></textarea>';
  assert.deepEqual(await fontMin(body, FIELDS, 16), { ok: true });
});

test("fontMin fails a field under the size and names it", async () => {
  const body = '<input aria-label="Name" style="font-size: 16px"><input aria-label="Days" style="font-size: 15px"><select name="pick" style="font-size: 12px"><option>a</option></select>';
  assert.equal((await fontMin(body, FIELDS, 16)).fail, 'input "Days" renders at 15 px, under 16; select "pick" renders at 12 px, under 16');
});

test("fontMin fails when no field is visible to read", async () => {
  const body = '<input aria-label="Hidden" style="display: none"><textarea style="visibility: hidden"></textarea>';
  assert.equal((await fontMin(body, FIELDS, 16)).fail, "no visible input, select, textarea to read a font size from");
});

test("the parts of a run hold every state once", () => {
  const all = Array.from({ length: 11 }, (_, i) => i);
  assert.deepEqual(partOf(all, null), all);
  [1, 2, 4, 11].forEach((n) => {
    const parts = Array.from({ length: n }, (_, i) => partOf(all, `${i + 1}/${n}`));
    assert.deepEqual(parts.flat().sort((a, b) => a - b), all);
  });
});

test("a part that is not k of n is refused", () => {
  ["0/4", "5/4", "1", "1/0", "a/b", "1/4/2", "-1/4", ""].forEach((part) => assert.throws(() => partOf([1], part), /is not k\/n with k from 1 to n/));
});

test("the probe runs when started through a symlink to it", async () => {
  const dir = await mkdtemp(join(tmpdir(), "webboard-probe-link-"));
  try {
    const link = join(dir, "probe.mjs");
    await symlink(fileURLToPath(new URL("./layout-probe.mjs", import.meta.url)), link);
    const child = spawn(process.execPath, [link, "--only", "no-such-state"], { stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (d) => {
      stderr += d.toString();
    });
    const code = await new Promise((done) => child.once("close", done));
    assert.equal(code, 2);
    assert.equal(stderr, "layout-probe: not measured: --only no-such-state matched no state\n");
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("hit44 fails when no visible element matches, so a mistyped selector does not pass", async () => {
  const got = await hit44('<button class="b" style="width: 30px; height: 30px; display: none">Gone</button>', [".b", ".missing"]);
  assert.equal(got.fail, "no visible element matches .b, .missing, so no hit area was measured");
});

async function actAll(body, actions) {
  const { frameTree } = await page.cdp.send("Page.getFrameTree", {}, page.sessionId);
  await page.cdp.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: `<!doctype html><html><head><style>${CSS}</style></head><body>${body}</body></html>` }, page.sessionId);
  await evaluate(page.cdp, page.sessionId, ACT);
  const out = [];
  for (const a of actions) {
    if (typeof a === "string") await evaluate(page.cdp, page.sessionId, a);
    else out.push(await evaluate(page.cdp, page.sessionId, `window.__probeAct(${JSON.stringify(a)})`, true));
  }
  return out;
}

test("inWindow passes a box inside the window and fails one past its edge, naming it", async () => {
  assert.deepEqual(await act('<div class="m" style="position: absolute; left: 10px; top: 10px; width: 100px; height: 40px">In</div>', { inWindow: ".m" }), { ok: true });
  const got = await act('<div class="m" style="position: absolute; left: -50px; top: 10px; width: 100px; height: 40px">Out</div>', { inWindow: ".m" });
  assert.equal(got.fail, '.m: "Out" lies at -50,10 to 50,50, outside the window');
});

test("inWindow fails a row an ancestor's overflow clips, and passes one the ancestor holds", async () => {
  const clip = (left) => `<div class="c" style="position: absolute; left: 10px; top: 10px; width: 100px; height: 100px; overflow: hidden"><div class="r" style="position: absolute; left: ${left}px; top: 0; width: 80px; height: 20px">Row</div></div>`;
  assert.deepEqual(await act(clip(10), { inWindow: ".r" }), { ok: true });
  assert.equal((await act(clip(60), { inWindow: ".r" })).fail, '.r: "Row" is clipped by div.c');
});

test("inWindow passes a fixed box over an ancestor's overflow, and fails it where a transformed ancestor holds it or its own box clips a row", async () => {
  const menu = (outer, row) =>
    `<div class="c" style="position: absolute; left: 10px; top: 10px; width: 50px; height: 50px; overflow: hidden; ${outer}"><div class="m" style="position: fixed; left: 40px; top: 40px; width: 120px; height: 80px; overflow: auto"><div class="r" style="height: ${row}px">Row</div></div></div>`;
  assert.deepEqual(await act(menu("", 20), { inWindow: ".m" }), { ok: true });
  assert.deepEqual(await act(menu("", 20), { inWindow: ".r" }), { ok: true });
  assert.equal((await act(menu("transform: translateX(0)", 20), { inWindow: ".m" })).fail, '.m: "Row" is clipped by div.c');
  assert.equal((await act(menu("", 90), { inWindow: ".r" })).fail, '.r: "Row" is clipped by div.m');
});

test("inWindow fails when nothing matches", async () => {
  assert.equal((await act("<p>x</p>", { inWindow: ".none" })).fail, "no .none on screen to measure");
});

test("centredIn passes a centred box and fails one 2 px off", async () => {
  const box = (left) => `<div class="s" style="position: absolute; left: ${left}px; top: 100px; width: 200px; height: 100px">S</div>`;
  assert.deepEqual(await act(box(100), { centredIn: ".s" }), { ok: true });
  assert.equal((await act(box(102), { centredIn: ".s" })).fail, ".s sits 2 px across and 0 px down from the window's centre");
});

test("centredAcross passes a title centred in its bar and fails one 2 px off, outside the bar or missing", async () => {
  const bar = (left) => `<div class="bar" style="position: absolute; left: 50px; top: 10px; width: 300px; height: 44px"><h3 class="t" style="position: absolute; left: ${left}px; top: 0; width: 100px; margin: 0">T</h3></div>`;
  assert.deepEqual(await act(bar(100), { centredAcross: [".t", ".bar"] }), { ok: true });
  assert.equal((await act(bar(102), { centredAcross: [".t", ".bar"] })).fail, ".t sits 2 px across from the centre of its .bar");
  assert.equal((await act('<h3 class="t">T</h3>', { centredAcross: [".t", ".bar"] })).fail, ".t is not inside a .bar");
  assert.equal((await act("<p>x</p>", { centredAcross: [".t", ".bar"] })).fail, "no .t on screen to measure");
});

test("alerted passes the exact native discard asks sent and fails any other list, naming what was sent", async () => {
  const sent = (asks) => `<script>window.__PROBE_ALERTS__ = ${JSON.stringify(asks)};</script>`;
  const ask = { title: "Discard theme changes?", message: "Your colour changes are not saved yet.", confirm: { label: "Discard", destructive: true }, cancel: "Keep editing" };
  const want = [["Discard theme changes?", "Your colour changes are not saved yet."]];
  assert.deepEqual(await act(sent([ask]), { alerted: want }), { ok: true });
  assert.equal((await act(sent([]), { alerted: want })).fail, 'alert_ask sent [], not exactly [["Discard theme changes?","Your colour changes are not saved yet."]]');
  assert.equal((await act(sent([ask, ask]), { alerted: want })).fail, `alert_ask sent ${JSON.stringify([...want, ...want])}, not exactly ${JSON.stringify(want)}`);
  assert.equal((await act("<script>delete window.__PROBE_ALERTS__;</script>", { alerted: want })).fail, "the probe recorded no alert_ask list");
});

test("htmlMenu passes the exact groups, rows and checks of the one open HTML menu, and names what it shows otherwise", async () => {
  const menu =
    '<div role="menu"><div role="group" aria-label="Zoom"><div aria-hidden="true">Zoom</div><button role="menuitemcheckbox" aria-checked="true">Week</button><button role="menuitemcheckbox" aria-checked="false">Days</button></div>' +
    '<div role="separator"></div><div role="group"><button role="menuitem">Settings</button></div></div>';
  const rows = ["group Zoom", "Week ✓", "Days", "Settings"];
  assert.deepEqual(await act(menu, { htmlMenu: rows }), { ok: true });
  assert.equal((await act(menu, { htmlMenu: ["group Zoom", "Days", "Week ✓", "Settings"] })).fail, `the HTML menu shows ${JSON.stringify(rows)}, not exactly ["group Zoom","Days","Week ✓","Settings"]`);
  assert.equal((await act(menu, { htmlMenu: ["Settings"] })).fail, `the HTML menu shows ${JSON.stringify(rows)}, not exactly ["Settings"]`);
  assert.equal((await act("<p>x</p>", { htmlMenu: rows })).fail, `0 HTML menus are open, not one with ${JSON.stringify(rows)}`);
  assert.equal((await act(menu + menu, { htmlMenu: rows })).fail, `2 HTML menus are open, not one with ${JSON.stringify(rows)}`);
  assert.equal((await act(`<div style="display: none">${menu}</div>`, { htmlMenu: rows })).fail, `0 HTML menus are open, not one with ${JSON.stringify(rows)}`);
});

test("corner passes a control near its box's corner and fails one past the gap, out of the box or in no box", async () => {
  const body = (left, top) =>
    `<div class="m" style="position: absolute; left: 100px; top: 50px; width: 200px; height: 120px"><button class="x" style="position: absolute; left: ${left}px; top: ${top}px; width: 24px; height: 24px; margin: 0">X</button></div>`;
  assert.deepEqual(await act(body(16, 18), { corner: [".x", ".m", "top-leading", 20] }), { ok: true });
  assert.equal((await act(body(24, 18), { corner: [".x", ".m", "top-leading", 20] })).fail, ".x sits 24 px from the leading side and 18 px from the top of its .m, more than 20");
  assert.deepEqual(await act(body(164, 4), { corner: [".x", ".m", "top-trailing", 12] }), { ok: true });
  assert.equal((await act(body(16, 4), { corner: [".x", ".m", "top-trailing", 12] })).fail, ".x sits 160 px from the trailing side and 4 px from the top of its .m, more than 12");
  assert.equal((await act(body(-4, 4), { corner: [".x", ".m", "top-leading", 20] })).fail, ".x runs out of its .m");
  assert.equal((await act('<button class="x">X</button>', { corner: [".x", ".m", "top-leading", 20] })).fail, ".x is not inside a .m");
  assert.equal((await act("<p>x</p>", { corner: [".x", ".m", "top-leading", 20] })).fail, "no .x on screen to measure");
});

test("kept passes a box that stayed and names the edges of one that moved", async () => {
  const body = '<div class="k" style="position: absolute; left: 10px; top: 10px; width: 100px; height: 40px">K</div>';
  assert.deepEqual(await actAll(body, [{ keep: ".k" }, { kept: ".k" }]), [{ ok: true }, { ok: true }]);
  const moved = await actAll(body, [{ keep: ".k" }, 'document.querySelector(".k").style.left = "30px"', { kept: ".k" }]);
  assert.equal(moved[1].fail, ".k moved: left 10 -> 30, right 110 -> 130");
  assert.equal((await act('<div class="j">J</div>', { kept: ".j" })).fail, ".j was never kept");
});

test("trailsIn passes a control at its box's content edge less its gap, clear of the one before, and fails one off the edge, touching it, out of the box or missing", async () => {
  const body = (left, chip) =>
    `<header class="h" style="position: absolute; left: 20px; top: 10px; width: 300px; height: 40px; padding: 0 12px; border-right: 3px solid black"><button class="p" style="position: absolute; left: ${left}px; top: 0; width: 60px; height: 30px; margin: 0">Plans</button><button class="c" style="position: absolute; left: ${chip}px; top: 0; width: 36px; height: 30px; margin: 0">C</button></header>`;
  const spec = { trailsIn: [".c", ".h", 2, ".p"] };
  assert.deepEqual(await act(body(12, 274), spec), { ok: true });
  assert.deepEqual(await act(body(12, 275), spec), { ok: true });
  assert.equal((await act(body(12, 80), spec)).fail, ".c has its right edge at 136 px, not at its .h's content edge less 2 px, 330 px");
  assert.equal((await act(body(220, 274), spec)).fail, ".c touches .p: its left edge at 294 px, .p's right edge at 300 px");
  assert.equal((await act(body(214, 274), spec)).fail, ".c touches .p: its left edge at 294 px, .p's right edge at 294 px");
  assert.equal((await act('<button class="c">C</button><button class="p">P</button>', spec)).fail, ".c is not inside a .h");
  assert.equal((await act('<header class="h"><button class="c">C</button></header>', spec)).fail, "no .p on screen to measure");
  assert.equal((await act("<p>x</p>", spec)).fail, "no .c on screen to measure");
});

test("meets passes edges that touch and fails a gap", async () => {
  const body = (top) => `<div class="a" style="position: absolute; left: 0; top: 0; width: 100px; height: 40px">A</div><div class="b" style="position: absolute; left: 0; top: ${top}px; width: 100px; height: 40px">B</div>`;
  assert.deepEqual(await act(body(40), { meets: [".b", "top", ".a", "bottom"] }), { ok: true });
  assert.equal((await act(body(44), { meets: [".b", "top", ".a", "bottom"] })).fail, ".b has its top edge at 44 px, not at .a's bottom edge, 40 px");
});

test("uncovered passes buttons on top and fails one under another box", async () => {
  const body = (z) => `<button class="u" style="position: absolute; left: 10px; top: 10px; width: 60px; height: 30px">Go</button><div style="position: absolute; left: 0; top: 0; width: 200px; height: 100px; z-index: ${z}; background: black"></div>`;
  assert.deepEqual(await act(body(-1), { uncovered: ".u" }), { ok: true });
  assert.equal((await act(body(1), { uncovered: ".u" })).fail, '1 of 1 .u are covered at their centre: "Go"');
});

test("still waits for a running transition to finish", async () => {
  const body = '<style>.t { position: absolute; left: 0; top: 0; width: 50px; height: 50px; transition: transform 300ms linear; } .t.on { transform: translateX(100px); }</style><div class="t">T</div>';
  const got = await actAll(body, ['document.querySelector(".t").getBoundingClientRect(); document.querySelector(".t").classList.add("on"); void document.querySelector(".t").getBoundingClientRect()', { still: true }]);
  assert.deepEqual(got, [{ ok: true }]);
  const left = await evaluate(page.cdp, page.sessionId, 'document.querySelector(".t").getBoundingClientRect().left');
  assert.equal(left, 100);
});

test("still waits for a transition beside an infinite animation, and does not wait on the infinite one", async () => {
  const body =
    '<style>@keyframes pulse { from { opacity: 1; } to { opacity: 0.5; } } .p { animation: pulse 1s ease-in-out infinite; } .t { position: absolute; left: 0; top: 0; width: 50px; height: 50px; transition: transform 300ms linear; } .t.on { transform: translateX(100px); }</style><div class="p">P</div><div class="t">T</div>';
  const started = Date.now();
  const got = await actAll(body, ['document.querySelector(".t").getBoundingClientRect(); document.querySelector(".t").classList.add("on"); void document.querySelector(".t").getBoundingClientRect()', { still: true }]);
  assert.deepEqual(got, [{ ok: true }]);
  assert.ok(Date.now() - started < 5000);
  const left = await evaluate(page.cdp, page.sessionId, 'document.querySelector(".t").getBoundingClientRect().left');
  assert.equal(left, 100);
});

test("style reads a pseudo-element's used size and names it when it differs", async () => {
  const body = '<style>.x { position: relative; width: 28px; height: 28px; } .x::after { content: ""; position: absolute; inset: 2px; }</style><button class="x">X</button>';
  assert.deepEqual(await act(body, { style: [".x", "width", "24px", "::after"] }), { ok: true });
  assert.deepEqual(await act(body, { style: [".x", "width", "28px", "::after"] }), { fail: '.x::after has width: "24px", not "28px"' });
  assert.deepEqual(await act(body, { style: [".x", "width", "28px"] }), { ok: true });
});

test("aligned passes outline rows level with their chart rows and fails a row or a bar off its chart row", async () => {
  const body = (rowShift, barTop) =>
    `<div class="tl-row" data-row="a" style="position: absolute; left: 0; top: ${rowShift}px; width: 100px; height: 34px">A</div>` +
    `<div class="tl-row" data-row="b" style="position: absolute; left: 0; top: 34px; width: 100px; height: 34px">B</div>` +
    `<div class="tl-rowline" style="position: absolute; left: 120px; top: 0; width: 200px; height: 34px"></div>` +
    `<div class="tl-rowline" style="position: absolute; left: 120px; top: 34px; width: 200px; height: 34px"></div>` +
    `<div data-bar="b" style="position: absolute; left: 140px; top: ${barTop}px; width: 40px; height: 18px"></div>`;
  assert.deepEqual(await act(body(0, 42), { aligned: true }), { ok: true });
  assert.equal((await act(body(4, 42), { aligned: true })).fail, "row a has its top at 4 px, its chart row at 0 px");
  assert.equal((await act(body(0, 60), { aligned: true })).fail, "the bar of row b spans 60..78 px, outside its chart row 34..68");
  assert.equal((await act('<div class="tl-row" data-row="a">A</div>', { aligned: true })).fail, "1 .tl-row against 0 .tl-rowline");
  assert.equal((await act("<p>x</p>", { aligned: true })).fail, "no .tl-row to align with the chart");
  const group = (gbarTop, labelTop) =>
    `<div class="tl-row" data-row="g" style="position: absolute; left: 0; top: 0; width: 100px; height: 34px">G</div>` +
    `<div class="tl-rowline" style="position: absolute; left: 120px; top: 0; width: 200px; height: 34px"></div>` +
    `<div class="gbar" data-gbar="g" style="position: absolute; left: 140px; top: ${gbarTop}px; width: 40px; height: 6px"></div>` +
    `<div class="bar-label group-label" data-group-label="g" style="position: absolute; left: 190px; top: ${labelTop}px; width: 40px; height: 18px"></div>`;
  assert.deepEqual(await act(group(14, 8), { aligned: true }), { ok: true });
  assert.equal((await act(group(40, 8), { aligned: true })).fail, "the group bar of row g spans 40..46 px, outside its chart row 0..34");
  assert.equal((await act(group(14, 30), { aligned: true })).fail, "the group label of row g spans 30..48 px, outside its chart row 0..34");
  assert.equal(
    (
      await act(
        '<div class="tl-row" data-row="a" style="position: absolute; left: 0; top: 0; width: 100px; height: 34px">A</div><div class="tl-rowline" style="position: absolute; left: 120px; top: 0; width: 200px; height: 34px"></div>',
        { aligned: true },
      )
    ).fail,
    "none of the 1 rows has a bar to align",
  );
});

test("tabBar passes one install of the three tabs whose last state and theme cyan match, and the exact install state when asked, and names what was sent otherwise", async () => {
  const TABS = [
    { id: "timeline", title: "Timeline", image: "calendar.day.timeline.left" },
    { id: "board", title: "Board", image: "rectangle.split.3x1" },
    { id: "list", title: "List", image: "list.bullet" },
  ];
  const sent = (calls) => `<script>window.__PROBE_TABBAR__ = ${JSON.stringify(calls)};</script>`;
  const install = (state, tabs = TABS) => ({ cmd: "tabbar_install", args: { bar: { tabs, state } } });
  const set = (state) => ({ cmd: "tabbar_set", args: { state } });
  const shown = { selected: "board", hidden: false, tint: "#24E0FF" };
  const want = (selected, hidden, install = null) => ({ tabBar: { selected, hidden, tint: "#24E0FF", install } });
  assert.deepEqual(await act(sent([install(shown)]), want("board", false)), { ok: true });
  assert.deepEqual(await act(sent([install(shown), set({ ...shown, hidden: true })]), want("board", true)), { ok: true });
  assert.equal(
    (await act(sent([install(shown), set({ ...shown, hidden: true })]), want("board", false))).fail,
    'the last tab bar state sent is {"selected":"board","hidden":true,"tint":"#24E0FF"} (tabbar_set), not selected board and hidden false',
  );
  assert.equal((await act(sent([]), want("board", false))).fail, "tabbar_install was sent 0 times, not once");
  assert.equal((await act(sent([install(shown), install(shown)]), want("board", false))).fail, "tabbar_install was sent 2 times, not once");
  assert.match((await act(sent([install(shown, TABS.slice(0, 2))]), want("board", false))).fail, /^tabbar_install sent the tabs /);
  assert.equal((await act(sent([install({ ...shown, tint: "cyan" })]), want("board", false))).fail, "the tab bar tint \"cyan\" is not the theme's cyan #24E0FF");
  assert.equal((await act(sent([install({ ...shown, tint: "#24E0FE" })]), want("board", false))).fail, "the tab bar tint \"#24E0FE\" is not the theme's cyan #24E0FF");
  const hiddenAsk = { selected: "board", hidden: true, tint: "#24E0FF" };
  assert.deepEqual(await act(sent([install(hiddenAsk), set(shown)]), want("board", false, hiddenAsk)), { ok: true });
  assert.equal(
    (await act(sent([install(shown)]), want("board", false, hiddenAsk))).fail,
    'tabbar_install asked {"selected":"board","hidden":false,"tint":"#24E0FF"}, not exactly {"selected":"board","hidden":true,"tint":"#24E0FF"}',
  );
  assert.match((await act(sent([install({ ...hiddenAsk, extra: 1 }), set(shown)]), want("board", false, hiddenAsk))).fail, /^tabbar_install asked /);
  assert.equal((await act("<script>delete window.__PROBE_TABBAR__;</script>", want("board", false))).fail, "the probe recorded no tabbar_* list");
});

test("pickTab and barGeometry call every tabbar listener with the payload, and fail when the page listens to none", async () => {
  const heard = `<script>window.__PROBE_LISTENERS__ = { "tabbar-picked": [7], "tabbar-geometry": [8] }; window.got = []; window._7 = function (e) { window.got.push(e); }; window._8 = function (e) { window.got.push(e); };</script>`;
  assert.deepEqual(await actAll(heard, [{ pickTab: ["list", true] }, { barGeometry: 64 }]), [{ ok: true }, { ok: true }]);
  assert.deepEqual(await evaluate(page.cdp, page.sessionId, "window.got"), [
    { event: "tabbar-picked", id: 0, payload: { id: "list", again: true } },
    { event: "tabbar-geometry", id: 0, payload: { height: 64 } },
  ]);
  assert.equal((await act("<script>window.__PROBE_LISTENERS__ = {};</script>", { pickTab: ["list", false] })).fail, "the page listens to no tabbar-picked event");
  assert.equal((await act("<script>window.__PROBE_LISTENERS__ = {};</script>", { barGeometry: 83 })).fail, "the page listens to no tabbar-geometry event");
});

test("insetBy passes a phone shell padded by the bar with its main area above it, and fails a wrong padding or a main area under the bar", async () => {
  const shell = (pad, mainHeight) =>
    `<div class="app phone" style="box-sizing: border-box; height: 300px; padding-bottom: ${pad}px; display: flex; flex-direction: column"><div class="phone-main" style="height: ${mainHeight}px; flex: none"></div></div>`;
  assert.deepEqual(await act(shell(83, 217), { insetBy: 83 }), { ok: true });
  assert.equal((await act(shell(0, 217), { insetBy: 83 })).fail, ".app.phone has padding-bottom 0px, not 83px");
  assert.equal((await act(shell(83, 260), { insetBy: 83 })).fail, ".phone-main ends at 260 px, under the 83 px tab bar of the 300 px window");
  assert.equal((await act("<div></div>", { insetBy: 83 })).fail, "no .app.phone and .phone-main to measure the tab bar inset on");
});

test("placed reads the view written to webboard.place", async () => {
  const stored = (place) =>
    `<script>var held = ${JSON.stringify(place === null ? {} : { "webboard.place": JSON.stringify(place) })}; Object.defineProperty(window, "localStorage", { configurable: true, value: { getItem: function (k) { return k in held ? held[k] : null; } } });</script>`;
  assert.deepEqual(await act(stored({ view: "list" }), { placed: "list" }), { ok: true });
  assert.equal((await act(stored({ view: "board" }), { placed: "list" })).fail, 'webboard.place holds the view "board", not "list"');
  assert.equal((await act(stored(null), { placed: "list" })).fail, "no webboard.place was written");
});

test("aligned in chart mode skips the outline rows a collapsed outline does not lay out, and still fails a bar off its chart row", async () => {
  const body = (barTop) =>
    `<div style="display: none"><div class="tl-row" data-row="a">A</div><div class="tl-row" data-row="b">B</div></div>` +
    `<div class="tl-rowline" style="position: absolute; left: 120px; top: 0; width: 200px; height: 34px"></div>` +
    `<div class="tl-rowline" style="position: absolute; left: 120px; top: 34px; width: 200px; height: 34px"></div>` +
    `<div data-bar="b" style="position: absolute; left: 140px; top: ${barTop}px; width: 40px; height: 18px"></div>`;
  assert.equal((await act(body(42), { aligned: true })).fail, "row b has its top at 0 px, its chart row at 34 px");
  assert.deepEqual(await act(body(42), { aligned: "chart" }), { ok: true });
  assert.equal((await act(body(60), { aligned: "chart" })).fail, "the bar of row b spans 60..78 px, outside its chart row 34..68");
  await assert.rejects(act(body(42), { aligned: "rows" }));
});

test("clickWith aims at a matched box and carries the modifiers, and fails a covered or missing one", async () => {
  const box = '<div class="name" style="width: 100px; height: 20px">Dome</div>';
  assert.deepEqual(await act(box, { clickWith: [".name", 4] }), { at: [6, 10], modifiers: 4 });
  assert.equal((await act(`${box}<div class="lid" style="position: fixed; inset: 0"></div>`, { clickWith: [".name", 8] })).fail, ".name is covered at 6,10 by div.lid");
  assert.match((await act("<p>x</p>", { clickWith: [".name", 4] })).fail, /^no \.name/);
});

test("endsAbove passes a box that stops above another and fails one that reaches it or a missing one", async () => {
  const at = (top, name) => `<div class="${name}" style="position: fixed; top: ${top}px; left: 0; width: 50px; height: 20px">x</div>`;
  assert.deepEqual(await act(at(10, "row") + at(30, "bar"), { endsAbove: [".row", ".bar"] }), { ok: true });
  assert.equal((await act(at(15, "row") + at(30, "bar"), { endsAbove: [".row", ".bar"] })).fail, ".row ends at 35 px, under the top of .bar, 30 px");
  assert.equal((await act(at(10, "row"), { endsAbove: [".row", ".bar"] })).fail, "no .bar on screen to measure");
});

test("scrolledTo passes a scroller down or back at the top and fails one that is not", async () => {
  const box = (top) => `<div class="s" style="height: 50px; overflow: auto"><div style="height: 500px"></div></div><script>document.querySelector(".s").scrollTop = ${top};</script>`;
  assert.deepEqual(await act(box(100), { scrolledTo: [".s", "down"] }), { ok: true });
  assert.equal((await act(box(0), { scrolledTo: [".s", "down"] })).fail, ".s is at scrollTop 0, not scrolled down");
  assert.deepEqual(await act(box(0), { scrolledTo: [".s", "top"] }), { ok: true });
  assert.equal((await act(box(100), { scrolledTo: [".s", "top"] })).fail, ".s is still at scrollTop 100 after 2000 ms, not back at the top");
  assert.equal((await act("<div></div>", { scrolledTo: [".s", "top"] })).fail, "no .s to read the scroll of");
});

test("unexpectedAlerts: a native ask fails a state unless the state asserts its alerts", () => {
  const plain = { actions: [{ click: ["button"] }] };
  const asserting = { actions: [{ click: ["button"] }, { alerted: ["Discard theme changes?"] }] };
  assert.equal(unexpectedAlerts(plain, []), null);
  assert.equal(unexpectedAlerts(asserting, ["Discard theme changes?"]), null);
  assert.equal(unexpectedAlerts(plain, ["Remove person", "Delete step"]), 'the app asked alert_ask ["Remove person","Delete step"], and the state asserts no alert');
});

const headOf = (width, o = {}) =>
  `<div class="detail-head" style="display: flex; flex-wrap: ${o.wrap === true ? "wrap" : "nowrap"}; align-items: center; width: ${width}px"><span class="kind" style="min-width: 0; overflow: hidden; white-space: nowrap; text-overflow: ellipsis">MILESTONE</span><div class="detail-stepper" style="display: flex; flex: none; margin-left: auto"><button class="detail-prev" style="flex: none; width: 28px; height: 28px"></button><span class="detail-pos" style="display: grid; place-items: center; ${o.pos ?? "min-width: 90px"}">1 / 3</span><button class="detail-next" style="flex: none; width: 28px; height: 28px"></button></div>${o.split === true ? '<i style="flex: 0 0 100%"></i>' : ""}<button class="detail-expand" style="flex: none; width: 28px; height: 28px${o.split === true ? "; margin-left: auto" : ""}"></button><button class="inspector-close" style="flex: none; width: 28px; height: 28px"></button></div>`;

const ROWS1 = { headRows: [".detail-head", 1, "9999 / 9999"] };
const ROWS2 = { headRows: [".detail-head", 2, "9999 / 9999"] };

test("headRows passes a detail head on one row with the counter written in, and fails one that wraps or spills", async () => {
  assert.deepEqual(await act(headOf(400), ROWS1), { ok: true });
  assert.equal((await act(headOf(200, { wrap: true }), ROWS1)).fail, '.detail-head runs onto more than one row with "9999 / 9999": span.kind, button.inspector-close sit off the stepper\'s row');
  assert.equal((await act(headOf(200), ROWS1)).fail, '.detail-head spills button.inspector-close out of its 200 px with "9999 / 9999"');
  assert.equal((await act("<div></div>", ROWS1)).fail, "no .detail-head on screen to lay out");
});

test("headRows fails a counter its stepper clips", async () => {
  assert.equal((await act(headOf(400, { pos: "width: 20px; overflow: hidden; white-space: nowrap" }), ROWS1)).fail, '.detail-head clips its counter "9999 / 9999" to 20 px');
});

test("headRows passes a head split into kind and stepper over expand and close, and fails one that is not", async () => {
  assert.deepEqual(await act(headOf(260, { wrap: true, split: true }), ROWS2), { ok: true });
  assert.equal((await act(headOf(400), ROWS2)).fail, '.detail-head is not split into kind and stepper over button.detail-expand, button.inspector-close with "9999 / 9999"');
});

test("widths passes boxes all inside the range and within 1 px of each other, and names the first one out of range, an uneven spread or none", async () => {
  const body = (a, b) => `<div style="display: flex"><div class="w" style="flex: none; width: ${a}px; height: 10px"></div><div class="w" style="flex: none; width: ${b}px; height: 10px"></div></div>`;
  assert.deepEqual(await act(body(150, 150.8), { widths: [".w", 100, null] }), { ok: true });
  assert.deepEqual(await act(body(100, 100), { widths: [".w", 100, 100] }), { ok: true });
  assert.equal((await act(body(150, 152), { widths: [".w", 100, null] })).fail, ".w are 150..152 px wide, more than 1 px apart");
  assert.equal((await act(body(90, 90), { widths: [".w", 100, null] })).fail, ".w is 90 px wide, not 100.. px");
  assert.equal((await act(body(120, 120), { widths: [".w", 100, 100] })).fail, ".w is 120 px wide, not 100..100 px");
  assert.equal((await act("<p>x</p>", { widths: [".w", 100, null] })).fail, "no .w on screen to measure");
});

test("scrollsX passes a box that scrolls sideways when asked to and one that fits exactly when not, and names the other", async () => {
  const body = (inner) => `<div class="s" style="width: 200px; overflow-x: auto"><div style="width: ${inner}px; height: 10px"></div></div>`;
  assert.deepEqual(await act(body(300), { scrollsX: [".s", true] }), { ok: true });
  assert.deepEqual(await act(body(200), { scrollsX: [".s", false] }), { ok: true });
  assert.equal((await act(body(200), { scrollsX: [".s", true] })).fail, ".s does not scroll sideways: 200 of 200 px");
  assert.equal((await act(body(201), { scrollsX: [".s", false] })).fail, ".s scrolls sideways: 201 of 200 px");
  assert.equal((await act("<p>x</p>", { scrollsX: [".s", false] })).fail, "no .s on screen to measure");
});

test("movedBy passes an edge that moved by exactly the distance since it was kept, and names one that moved otherwise or was never kept", async () => {
  const body = '<div class="m" style="position: absolute; left: 10px; top: 10px; width: 100px; height: 40px">M</div>';
  const widen = (px) => `document.querySelector(".m").style.width = "${px}px"`;
  assert.deepEqual(await actAll(body, [{ keep: ".m" }, widen(160), { movedBy: [".m", "right", 60] }, { movedBy: [".m", "left", 0] }]), [{ ok: true }, { ok: true }, { ok: true }]);
  const off = await actAll(body, [{ keep: ".m" }, widen(150), { movedBy: [".m", "right", 60] }]);
  assert.equal(off[1].fail, ".m has its right edge 50 px from where it was kept, not 60 px");
  assert.equal((await act('<div class="n">N</div>', { movedBy: [".n", "right", 60] })).fail, ".n was never kept");
});

test("widest passes when the named box is the widest match and names the wider one otherwise", async () => {
  const body = (a, b) => `<div style="display: flex"><div class="c a" style="flex: none; width: ${a}px; height: 10px"></div><div class="c b" style="flex: none; width: ${b}px; height: 10px"></div></div>`;
  assert.deepEqual(await act(body(200, 120), { widest: [".c", ".a"] }), { ok: true });
  assert.equal((await act(body(100, 120), { widest: [".c", ".a"] })).fail, ".a is 100 px wide, narrower than a .c of 120 px");
  assert.equal((await act(body(100, 120), { widest: [".c", ".z"] })).fail, "no .z on screen to measure");
});

test("trailsIn with no control before it checks the content edge alone", async () => {
  const body = (w) => `<div class="h" style="position: absolute; left: 20px; top: 10px; width: 300px; height: 40px; padding: 0 12px"><div class="t" style="width: ${w}px; height: 20px"></div></div>`;
  assert.deepEqual(await act(body(300), { trailsIn: [".t", ".h", 0, null] }), { ok: true });
  assert.deepEqual(await act(body(260), { trailsIn: [".t", ".h", 40, null] }), { ok: true });
  assert.equal((await act(body(260), { trailsIn: [".t", ".h", 0, null] })).fail, ".t has its right edge at 292 px, not at its .h's content edge less 0 px, 332 px");
});

test("shareOf passes a box within 1 px of its share of another box's inner width and names one further off", async () => {
  const body = (w) => `<div class="s" style="width: 896px; overflow: auto"><div class="c" style="width: ${w}px; height: 10px"></div></div>`;
  assert.deepEqual(await act(body(300), { shareOf: [".c", ".s", 300, 896] }), { ok: true });
  assert.deepEqual(await act(body(301), { shareOf: [".c", ".s", 300, 896] }), { ok: true });
  assert.equal((await act(body(149), { shareOf: [".c", ".s", 300, 896] })).fail, ".c is 149 px wide, not within 1 px of 300/896 of .s's 896 px, 300 px");
  assert.equal((await act("<p>x</p>", { shareOf: [".c", ".s", 300, 896] })).fail, "no .c on screen to measure");
});

test("endsBefore passes a box whose right edge stops at least the gap short of its box's content edge, and names one that reaches it", async () => {
  const body = (w) => `<div class="h" style="position: absolute; left: 20px; top: 10px; width: 300px; height: 40px; padding: 0 12px"><div class="t" style="width: ${w}px; height: 20px"></div></div>`;
  assert.deepEqual(await act(body(260), { endsBefore: [".t", ".h", 40] }), { ok: true });
  assert.equal((await act(body(290), { endsBefore: [".t", ".h", 40] })).fail, ".t has its right edge at 322 px, not at least 40 px before its .h's content edge, 332 px");
  assert.equal((await act('<div class="t">T</div>', { endsBefore: [".t", ".h", 1] })).fail, ".t is not inside a .h");
});

test("within passes a sort arrow inside its head cell and names one that hangs out of it or a wrong count", async () => {
  const body = (left) => `<table style="border-collapse: collapse; table-layout: fixed"><tr><th style="position: relative; width: 96px; height: 34px; padding: 0; overflow: hidden"><span class="sort-chev" style="position: absolute; top: 10px; left: ${left}px; width: 18px; height: 14px">▲</span></th></tr></table>`;
  assert.deepEqual(await act(body(70), { within: [".sort-chev", "th", 1] }), { ok: true });
  assert.equal((await act(body(90), { within: [".sort-chev", "th", 1] })).fail, '1 .sort-chev are empty or not inside their th: "▲"');
  assert.equal((await act(body(70), { within: [".sort-chev", "th", 2] })).fail, ".sort-chev matches 1 elements, not 2");
});

const REFUSED = "Failed to refresh params, reconnecting with stale params AppError: Lapsed.";
const TRACE = `${REFUSED}\n    at http://127.0.0.1:50311/assets/index-a1.js:12:9\n    at async o (http://127.0.0.1:50311/assets/index-a1.js:14:2)`;

test("the refused reconnect of a lapsed share is accepted once, with any stack", () => {
  const logs = [{ refusedReconnect: REFUSED }];
  assert.deepEqual(logFaults(logs, [TRACE]), { missing: [], unexpected: [] });
  assert.deepEqual(logFaults(logs, []), { missing: [REFUSED], unexpected: [] });
  assert.deepEqual(logFaults(logs, [TRACE, TRACE]), { missing: [], unexpected: [TRACE] });
});

test("nothing near the refused reconnect is accepted, and no other state accepts it", () => {
  const logs = [{ refusedReconnect: REFUSED }];
  const other = ["Failed to refresh params, reconnecting with stale params AppError: No connection.", `${REFUSED} And more.`, `${REFUSED}\nTypeError: x is undefined`, `Error: ${REFUSED}`];
  other.forEach((e) => assert.deepEqual(logFaults(logs, [e]), { missing: [REFUSED], unexpected: [e] }));
  assert.deepEqual(logFaults([], [TRACE]), { missing: [], unexpected: [TRACE] });
  assert.deepEqual(logFaults([REFUSED], [TRACE]), { missing: [REFUSED], unexpected: [TRACE] });
});

test("a thrown error is matched by its message on the first line of its trace, and nothing else is", () => {
  const logs = [{ thrown: "device.json is not valid: EOF" }];
  const trace = "AppError: device.json is not valid: EOF\n    at call (http://127.0.0.1/assets/index.js:1:2)";
  assert.deepEqual(logFaults(logs, [trace]), { missing: [], unexpected: [] });
  ["AppError: other\n    at device.json is not valid: EOF", "device.json is not valid: EOF", "AppError: device.json is not valid: EOF at line 1"].forEach((e) =>
    assert.deepEqual(logFaults(logs, [e]), { missing: ["device.json is not valid: EOF"], unexpected: [e] }),
  );
  assert.deepEqual(logFaults(logs, [trace, trace]), { missing: [], unexpected: [trace] });
});

test("oneLine with parts passes a text and a button on one line, and fails one on the next line or one part alone", async () => {
  const body = (top) => `<div class="b" style="position: relative; width: 300px; height: 80px"><span style="position: absolute; left: 0; top: 0; height: 30px">By hand</span><button style="position: absolute; left: 100px; top: ${top}px; width: 60px; height: 30px; margin: 0">Group</button></div>`;
  assert.deepEqual(await act(body(0), { oneLine: ".b", parts: true }), { ok: true });
  assert.match((await act(body(40), { oneLine: ".b", parts: true })).fail, /sit off the first part's line$/);
  assert.equal((await act('<div class="b"><button>Group</button></div>', { oneLine: ".b", parts: true })).fail, ".b shows 1 parts, too few to tell a row");
  assert.equal((await act(body(0), { oneLine: ".b" })).fail, ".b shows 1 controls, too few to tell a row");
});

test("eachWidth passes boxes of different widths in the range and names the first one out of it", async () => {
  const body = (w) => `<div class="v" style="width: 80px">A</div><div class="v" style="width: ${w}px">B</div>`;
  assert.deepEqual(await act(body(260), { eachWidth: [".v", 0, 260] }), { ok: true });
  assert.equal((await act(body(262), { eachWidth: [".v", 0, 260] })).fail, "1 of 2 .v are not 0..260 px wide, first 262 px");
  assert.equal((await act("<p>x</p>", { eachWidth: [".v", 0, 260] })).fail, "no .v on screen to measure");
});

async function measured(body, state = {}) {
  const { frameTree } = await page.cdp.send("Page.getFrameTree", {}, page.sessionId);
  await page.cdp.send("Page.setDocumentContent", { frameId: frameTree.frame.id, html: `<!doctype html><html><head><style>${CSS}</style></head><body><div id="root"><div class="app">${body}</div></div></body></html>` }, page.sessionId);
  const probe = { dialog: false, across: [], floats: [], clip: [], clipIn: [], fonts: [], fixture: { platform: null }, ...state };
  await evaluate(page.cdp, page.sessionId, `Object.assign(window, { __PROBE__: ${JSON.stringify(probe)}, __PROBE_MISSING__: [], __PROBE_ALERTS__: [], __PROBE_TICKETS__: {} }); true`);
  return evaluate(page.cdp, page.sessionId, MEASURE);
}

test("a dialog's area that scrolls sideways fails until the state declares it, and a declared area must scroll", async () => {
  const body = (overflow, wide) => `<div role="dialog" style="width: 200px; height: 100px"><div class="w" style="width: 180px; overflow-x: ${overflow}"><div style="width: ${wide}px; height: 20px">x</div></div></div>`;
  const faults = async (html, across) => (await measured(html, { dialog: true, across })).dialogs.faults;
  assert.match((await faults(body("auto", 400), []))[0], /div\.w overflows horizontally by 220px/);
  assert.deepEqual(await faults(body("auto", 400), [".w"]), []);
  assert.match((await faults(body("hidden", 400), [".w"]))[0], /div\.w overflows horizontally by 220px/);
  assert.deepEqual(await faults(body("auto", 100), [".w"]), ["no .w scrolls sideways inside div, though the state declares it"]);
});

test("a state names the dialogs it shows, and one more, one fewer or another one fails", async () => {
  const one = (name) => `<div role="dialog" class="${name}" style="width: 100px; height: 40px">x</div>`;
  const faults = async (html, dialog) => (await measured(html, { dialog })).dialogs.faults;
  assert.deepEqual(await faults(one("s") + one("p"), [".s", ".p"]), []);
  assert.deepEqual(await faults(one("s"), true), []);
  assert.deepEqual(await faults(one("s") + one("p"), true), ['2 elements have role="dialog", not one']);
  assert.deepEqual(await faults(one("s"), [".s", ".p"]), ['1 elements have role="dialog" (div.s), not one each of .s and .p']);
  assert.deepEqual(await faults(one("s") + one("p") + one("q"), [".s", ".p"]), ['3 elements have role="dialog" (div.s, div.p, div.q), not one each of .s and .p']);
  assert.deepEqual(await faults(one("s") + one("q"), [".s", ".p"]), ['2 elements have role="dialog" (div.s, div.q), not one each of .s and .p']);
});

test("a pane reaches its last element through a pane inside it, and one that is cut off still fails", async () => {
  const body = (inner) => `<div class="o" style="display: flex; width: 200px; height: 100px; overflow-x: auto; overflow-y: hidden"><div style="flex: none; width: 200px; height: 80px"></div><div style="flex: none; width: 200px; height: 80px; overflow-y: ${inner}"><div style="height: 300px"></div><p style="margin: 0; height: 20px">Last</p></div></div>`;
  const reached = async (html) => (await measured(html)).panes.map((p) => p.reached);
  assert.deepEqual(await reached(body("auto")), [true, true]);
  assert.deepEqual(await reached(body("hidden")), [false]);
});

test("a head whose visible sliver rounds onto the window's edge is not asked for, and one under a box is", async () => {
  const head = (top) => `<div style="position: absolute; left: 0; top: ${top}px; width: 100px; height: 40px" class="col-head">Head</div>`;
  const covered = async (html) => (await measured(html)).covered.length;
  assert.equal(await covered(`<div style="position: relative; height: 300px; overflow: hidden">${head(299.4)}</div>`), 0);
  assert.equal(await covered(`<div style="position: relative; height: 300px; overflow: hidden">${head(100)}</div>`), 0);
  assert.equal(await covered(`<div style="position: relative; height: 300px; overflow: hidden">${head(100)}<div style="position: absolute; left: 0; top: 90px; width: 200px; height: 80px"></div></div>`), 1);
});

test("a field that lies over its neighbour fails until the state declares it, and a declared field must do so", async () => {
  const body = (wide) => `<div style="display: flex"><div style="flex: none; width: 100px; height: 20px">Mira</div><div style="flex: none; display: flex; justify-content: flex-end; width: 80px; height: 20px"><input class="f" style="box-sizing: border-box; flex: none; width: ${wide}px; height: 20px"></div></div>`;
  const read = async (html, floats) => {
    const got = await measured(html, { floats });
    return [got.overpaints.length, got.idleFloats];
  };
  assert.deepEqual(await read(body(140), []), [1, []]);
  assert.deepEqual(await read(body(140), [".f"]), [0, []]);
  assert.deepEqual(await read(body(140), [".other"]), [1, [".other"]]);
  assert.deepEqual(await read(body(80), [".f"]), [0, [".f"]]);
});

test("rows of a scrolled list may lie under its head and head cells under the pinned one, and only then", async () => {
  const cell = "box-sizing: border-box; padding: 0; height: 30px; background: white";
  const body = (rows, shift) => `<div class="list-wrap" style="width: 200px; height: 90px; overflow: auto; scrollbar-width: none"><table class="list" style="table-layout: fixed; width: 400px; border-collapse: separate; border-spacing: 0"><thead><tr><th style="${cell}; position: sticky; top: 0; left: 0; z-index: 3; width: 100px">Name</th><th style="${cell}; position: sticky; top: 0; z-index: 2; width: 60px"><span style="position: relative; left: ${shift}px">Step</span></th><th style="${cell}; position: sticky; top: 0; z-index: 2">End</th></tr></thead><tbody>${`<tr><td style="${cell}; position: sticky; left: 0; z-index: 1; transform: translateY(${rows}px)">Row</td><td style="${cell}">Now</td><td style="${cell}">Nov</td></tr>`.repeat(8)}</tbody></table></div>`;
  const covered = async (html, top, left) => {
    await measured(html);
    await evaluate(page.cdp, page.sessionId, `Object.assign(document.querySelector(".list-wrap"), { scrollTop: ${top}, scrollLeft: ${left} }); true`);
    return (await evaluate(page.cdp, page.sessionId, MEASURE)).covered.length;
  };
  assert.equal(await covered(body(0, 0), 0, 0), 0);
  assert.equal(await covered(body(0, 0), 25, 0), 0);
  assert.equal(await covered(body(0, 0), 0, 70), 0);
  assert.notEqual(await covered(body(-25, 0), 0, 0), 0);
});

test("a toast may lie over a row of the list, never over its head, and nothing else may", async () => {
  const cell = "box-sizing: border-box; padding: 0; height: 30px; background: white";
  const body = (name, top) => `<div class="list-wrap" style="width: 200px; height: 90px; overflow: auto; scrollbar-width: none"><table class="list" style="table-layout: fixed; width: 200px; border-collapse: separate; border-spacing: 0"><thead><tr><th style="${cell}; position: sticky; top: 0; z-index: 2">Name</th></tr></thead><tbody><tr><td style="${cell}; position: sticky; left: 0">Add</td></tr></tbody></table></div><div class="${name}" style="position: fixed; left: 0; top: ${top}px; width: 200px; height: 30px; background: gray; z-index: 9">Deleted</div>`;
  const covered = async (name, top) => (await measured(body(name, top))).covered.length;
  assert.equal(await covered("toasts", 200), 0);
  assert.equal(await covered("toasts", 30), 0);
  assert.equal(await covered("toasts", 0), 1);
  assert.equal(await covered("banner", 30), 1);
});

const wholeWords = (body, skip = null) => act(body, { wholeWords: ["body", skip] });

test("wholeWords passes text that fits or wraps between words, and names a cut one and one broken in the middle", async () => {
  const box = (style, text, more = "") => `<p style="margin: 0; font: 10px monospace; ${style}"${more}>${text}</p>`;
  assert.deepEqual(await wholeWords(box("width: 80px", "Termine Fortschritt")), { ok: true });
  assert.deepEqual(await wholeWords(box("width: 60px", "Import-Export")), { ok: true });
  assert.match((await wholeWords(box("width: 40px; overflow: hidden; white-space: nowrap; text-overflow: ellipsis", "Fortschritt"))).fail, /^words cut or broken in body: "Fortschritt" cut by \d+ px$/);
  assert.match((await wholeWords(box("width: 50px; padding: 0 20px; box-sizing: content-box; overflow: hidden; white-space: nowrap; text-overflow: ellipsis", "Fortschritt"))).fail, /"Fortschritt" cut by \d+ px$/);
  assert.match((await wholeWords(box("width: 40px; overflow-wrap: anywhere", "Fortschritt"))).fail, /^words cut or broken in body: "Fortschritt" broken over 2 lines$/);
  assert.match((await wholeWords(`<div style="height: 8px; overflow: hidden">${box("line-height: 20px", "Timeline")}</div>`)).fail, /"Timeline" cut by \d+ px$/);
});

test("wholeWords leaves out what a scroller holds, what it is told to skip and text for screen readers, and fails when nothing is left", async () => {
  const wide = '<p style="margin: 0; width: 300px; white-space: nowrap">Fortschritt</p>';
  const cut = (attrs) => `<p ${attrs} style="width: 10px; overflow: hidden; white-space: nowrap">Fortschritt</p>`;
  assert.deepEqual(await wholeWords(`<div style="width: 20px; overflow: hidden"><div style="width: 20px; overflow-x: auto">${wide}</div></div>`), { ok: true });
  assert.deepEqual(await wholeWords(`<p>Timeline</p>${cut('class="data"')}`, ".data"), { ok: true });
  assert.deepEqual(await wholeWords('<p>Timeline</p><span style="position: absolute; width: 1px; height: 1px; overflow: hidden; white-space: nowrap">Fortschritt</span>'), { ok: true });
  assert.equal((await wholeWords(cut('class="data"'), ".data")).fail, "no word on screen in body to check");
});

test("wholeWords reads the placeholder of an empty field and leaves a filled one alone", async () => {
  const field = (value) => `<p>Suche</p><input value="${value}" placeholder="Einstellungen durchsuchen" style="font: 10px monospace; width: 60px; padding: 0; border: 0">`;
  assert.match((await wholeWords(field(""))).fail, /placeholder "Einstellungen durchsuchen" cut by \d+ px$/);
  assert.deepEqual(await wholeWords(field("Kuppel")), { ok: true });
});

test("noEnglish names English words in text, labels, titles and placeholders, and lets names in quotes and skipped parts be", async () => {
  const noEnglish = (body, skip = null) => act(body, { noEnglish: ["body", skip] });
  assert.deepEqual(await noEnglish('<p>Als Nächstes</p><button aria-label="Optionen für «Set the dome»">Neu</button><p class="data">Set the dome</p>', ".data"), { ok: true });
  assert.equal((await noEnglish('<p>Neu</p><p>Show the plan</p>')).fail, 'English in body: "Show the plan"');
  assert.equal((await noEnglish('<p>Neu</p><button aria-label="Close" title="Schliessen">x</button><input placeholder="Search">')).fail, 'English in body: aria-label "Close", placeholder "Search"');
  assert.equal((await noEnglish('<p class="data">Neu</p>', ".data")).fail, "no text on screen in body to read");
});
