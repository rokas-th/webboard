import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, chmodSync, cpSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, beforeEach, test } from "node:test";
import { fileURLToPath } from "node:url";

const FOLDER = fileURLToPath(new URL(".", import.meta.url));
const root = mkdtempSync(join(tmpdir(), "design-check-"));
const lead = join(root, "lead", "src", "design");
const copy = join(root, "copy");

const check = (...args) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [join(copy, "check.mjs"), ...args], { encoding: "utf8" });
  return { status, stdout, stderr };
};

beforeEach(() => {
  rmSync(join(root, "lead"), { recursive: true, force: true });
  rmSync(copy, { recursive: true, force: true });
  mkdirSync(join(root, "lead", "src"), { recursive: true });
  cpSync(FOLDER, lead, { recursive: true });
  cpSync(FOLDER, copy, { recursive: true });
});

after(() => rmSync(root, { recursive: true, force: true }));

test("a whole copy is in step, given as a checkout and as the folder itself", () => {
  [join(root, "lead"), lead].forEach((path) => {
    const { status, stdout, stderr } = check(path);
    assert.deepEqual([status, stderr], [0, ""]);
    assert.match(stdout, /^design: in step with .*, \d+ files, [0-9a-f]{64}\n$/);
  });
});

test("the host may differ, and may be missing", () => {
  appendFileSync(join(copy, "host.ts"), "export const other = 1;\n");
  assert.equal(check(lead).status, 0);
  rmSync(join(copy, "host.ts"));
  assert.equal(check(lead).status, 0);
});

test("only the host at the top of the folder is exempt", () => {
  writeFileSync(join(copy, "ui", "host.ts"), "export {};\n");
  const { status, stdout } = check(lead);
  assert.equal(status, 1);
  assert.match(stdout, /^extra here: +ui\/host\.ts$/m);
});

test("a changed file fails by name", () => {
  appendFileSync(join(copy, "tokens.css"), "\n");
  const { status, stdout } = check(lead);
  assert.equal(status, 1);
  assert.match(stdout, /^differs: +tokens\.css\ndesign: out of step with .*, 1 of \d+ files\n/);
});

test("a missing file fails by name", () => {
  rmSync(join(copy, "theme", "colour.ts"));
  const { status, stdout } = check(lead);
  assert.equal(status, 1);
  assert.match(stdout, /^missing here: theme\/colour\.ts\ndesign: out of step with .*, 1 of \d+ files\n/);
});

test("an extra file fails by name", () => {
  writeFileSync(join(copy, "own.css"), "");
  const { status, stdout } = check(lead);
  assert.equal(status, 1);
  assert.match(stdout, /^extra here: +own\.css\ndesign: out of step with .*, 1 of \d+ files\n/);
});

test("--print gives one hash that follows every file but the host, its content and its path", () => {
  const first = check("--print");
  assert.equal(first.status, 0);
  assert.match(first.stdout, /^[0-9a-f]{64}\n$/);
  appendFileSync(join(copy, "host.ts"), "export const other = 1;\n");
  assert.equal(check("--print").stdout, first.stdout);
  writeFileSync(join(copy, "a.css"), "x");
  const named = check("--print").stdout;
  assert.notEqual(named, first.stdout);
  rmSync(join(copy, "a.css"));
  writeFileSync(join(copy, "b.css"), "x");
  assert.notEqual(check("--print").stdout, named);
});

test("nothing it cannot read passes", () => {
  const refused = (...args) => {
    const { status, stdout, stderr } = check(...args);
    assert.deepEqual([status, stdout], [2, ""]);
    return stderr;
  };
  assert.match(refused(), /^usage: /);
  assert.match(refused("--prnt"), /^usage: /);
  assert.match(refused(lead, lead), /^usage: /);
  assert.match(refused(join(root, "gone")), /gone does not exist/);
  assert.match(refused(join(lead, "tokens.css")), /tokens\.css is a file, not a folder/);
  assert.match(refused(root), /is neither a checkout with src\/design nor a copy of the folder/);
  assert.match(refused(copy), /is this very folder/);
  symlinkSync(join(lead, "tokens.css"), join(lead, "linked.css"));
  assert.match(refused(lead), /linked\.css is neither a file nor a folder/);
  rmSync(join(lead, "linked.css"));
  chmodSync(join(lead, "tokens.css"), 0o000);
  assert.match(refused(lead), /EACCES/);
  chmodSync(join(lead, "tokens.css"), 0o644);
});
