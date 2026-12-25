import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { changes, isRead, textsOf } from "./texts.mjs";

const TOOL = fileURLToPath(new URL("./texts.mjs", import.meta.url));

const texts = (source, path = "src/a.tsx") => textsOf(path, source);

test("reads strings, templates with holes and JSX text", () => {
  assert.deepEqual(texts('const a = "Search"; const b = `${n} of ${m}`; const c = `plain`;'), ["Search", "{} of {}", "plain"]);
  assert.deepEqual(texts('const a = <p title="Close" className="x">\n  Nothing\n  here.  {n} left\n</p>;'), ["Nothing here.  {} left", "Close", "x"]);
  assert.deepEqual(texts("const a = <p>Due <b>today</b> or {when}</p>;"), ["Due ", " or {}", "today"]);
  assert.deepEqual(texts('const a = <p>{n}{" "}{open ? "open" : null}</p>;'), [" ", "open"]);
  assert.deepEqual(texts("const a = `a ${b ? `c ${d}` : \"e\"}`;"), ["a {}", "c {}", "e"]);
});

test("leaves out import paths, types and empty text", () => {
  assert.deepEqual(texts('import { a } from "./text"; export { b } from "./b"; export * from "./c"; type T = import("./d").D; type K = "one" | "two"; const e = await import("./e"); const f = "";'), []);
  assert.deepEqual(texts('import { a } from "./text"; const b: Record<"x", string> = { x: "Shown" };'), ["Shown"]);
});

test("reads the same words from a moved text", () => {
  const before = 'export const count = (a: number, b: number): string => `${a.toLocaleString("en-GB")} of ${b.toLocaleString("en-GB")}`;\nexport const Row = () => <b>Search…</b>;';
  const after = 'export const search = { count: (a: number, b: number): string => `${num("en-GB", a)} of ${num("en-GB", b)}`, row: "Search…" };';
  assert.deepEqual([...new Set(texts(before))].sort(), [...new Set(texts(after))].sort());
});

test("reads the sources of the app, without tests and German", () => {
  const read = ["src/ui/a.tsx", "src/main.tsx", "src/text/en/board.ts", "src/actions/copy.ts"];
  const skipped = ["src/ui/a.test.tsx", "src/test/session.ts", "src/text/de/board.ts", "src/styles/list.css", "scripts/a.ts", "src/vite-env.d.ts"];
  assert.deepEqual([...read, ...skipped].filter(isRead), read);
});

test("names what is gone and what is new, with the files", () => {
  const from = new Map([
    ["src/a.ts", ["Kept", "Old words", "Kept"]],
    ["src/b.ts", ["Old words"]],
  ]);
  const to = new Map([["src/text/en/a.ts", ["Kept", "New words"]]]);
  assert.deepEqual(changes(from, to), { gone: [["Old words", ["src/a.ts", "src/b.ts"]]], fresh: [["New words", ["src/text/en/a.ts"]]] });
  assert.deepEqual(changes(from, from), { gone: [], fresh: [] });
});

const repository = (t) => {
  const dir = mkdtempSync(join(tmpdir(), "texts-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const git = (...args) => {
    const r = spawnSync("git", ["-C", dir, "-c", "user.name=Test", "-c", "user.email=test@example.org", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" });
    assert.equal(r.status, 0, r.stderr);
    return r.stdout.trim();
  };
  const write = (path, text) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const commit = () => {
    git("add", "-A");
    git("commit", "-q", "-m", "x");
    return git("rev-parse", "HEAD");
  };
  const run = (...args) => spawnSync(process.execPath, [TOOL, ...args], { cwd: dir, encoding: "utf8" });
  git("init", "-q");
  return { write, commit, run };
};

test("compares two commits, and a commit with the working tree", (t) => {
  const { write, commit, run } = repository(t);
  write("src/a.tsx", 'export const A = () => <p title="Größe">Closes in {n} minutes</p>;\n');
  const first = commit();
  write("src/a.tsx", 'import { T } from "./text";\nexport const A = () => <p title={T.size}>{T.closes(n)}</p>;\n');
  write("src/text/index.ts", 'export const T = { size: "Größe", closes: (n: number) => `Closes in ${n} minutes` };\n');
  write("src/a.test.tsx", 'const x = "Only in a test";\n');
  const second = commit();
  const same = run(first, second);
  assert.deepEqual([same.status, same.stdout, same.stderr], [0, "No text is gone and none is new.\n", ""]);
  write("src/a.tsx", 'export const A = () => <p title="Size">Closed</p>;\n');
  const changed = run(second);
  assert.equal(changed.status, 1);
  assert.equal(changed.stdout, 'new   "Closed"  src/a.tsx\nnew   "Size"  src/a.tsx\n');
});

test("stops on a commit it does not know and on wrong arguments", (t) => {
  const { write, commit, run } = repository(t);
  write("src/a.ts", 'export const a = "A";\n');
  const first = commit();
  const unknown = run("nothere", first);
  assert.equal(unknown.status, 2);
  assert.match(unknown.stderr, /nothere/);
  const none = run();
  assert.deepEqual([none.status, none.stderr], [2, "Usage: scripts/texts.mjs <from> [<to>]\n"]);
});

test("stops on a source it cannot parse", () => {
  assert.throws(() => texts('const a = "unfinished', "src/broken.ts"), /src\/broken\.ts/);
});
