import { test } from "node:test";
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const WORKFLOWS = fileURLToPath(new URL("../.github/workflows/", import.meta.url));

test("every action is pinned to a commit and names its version", async () => {
  const files = (await readdir(WORKFLOWS)).filter((n) => /\.ya?ml$/.test(n));
  const used = (await Promise.all(files.map(async (n) => (await readFile(`${WORKFLOWS}${n}`, "utf8")).split("\n").filter((l) => /^\s*(- )?uses:/.test(l)).map((l) => `${n}: ${l.trim()}`)))).flat();
  assert.ok(used.length > 20, `only ${used.length} actions found`);
  assert.deepEqual(used.filter((l) => !/uses: [\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/.test(l)), []);
});

test("the snap build runs rustup-init only after its hash was checked", async () => {
  const text = await readFile(fileURLToPath(new URL("../snap/snapcraft.yaml", import.meta.url)), "utf8");
  const check = text.search(/echo "[0-9a-f]{64} {2}\$rustup_init" \| sha256sum --check --strict/);
  assert.ok(check > text.indexOf("rustup/archive/") && check < text.indexOf('"$rustup_init" -y'), "the hash check is missing or in the wrong place");
  assert.doesNotMatch(text, /\|\s*(ba)?sh\b/);
});
