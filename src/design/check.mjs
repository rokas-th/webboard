import { createHash } from "node:crypto";
import { readdir, readFile, realpath, stat } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

const USAGE = "usage: node src/design/check.mjs <path to a checkout or to another copy of the folder>\n       node src/design/check.mjs --print";

const OWN = fileURLToPath(new URL(".", import.meta.url));

const REPLACED = "host.ts";

class Unreadable extends Error {}

const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");

async function kindOf(path) {
  try {
    return (await stat(path)).isDirectory() ? "folder" : "file";
  } catch (e) {
    if (e.code === "ENOENT" || e.code === "ENOTDIR") return "none";
    throw e;
  }
}

async function folderAt(path) {
  const given = resolve(path);
  const found = await kindOf(given);
  if (found === "none") throw new Unreadable(`${given} does not exist`);
  if (found === "file") throw new Unreadable(`${given} is a file, not a folder`);
  const inside = join(given, "src", "design");
  if ((await kindOf(inside)) === "folder") return inside;
  if ((await kindOf(join(given, "check.mjs"))) === "file") return given;
  throw new Unreadable(`${given} is neither a checkout with src/design nor a copy of the folder`);
}

async function digestsOf(folder) {
  const entries = await readdir(folder, { withFileTypes: true, recursive: true });
  const odd = entries.find((e) => !e.isFile() && !e.isDirectory());
  if (odd !== undefined) throw new Unreadable(`${join(odd.parentPath, odd.name)} is neither a file nor a folder`);
  const paths = entries
    .filter((e) => e.isFile())
    .map((e) => relative(folder, join(e.parentPath, e.name)).split(sep).join("/"))
    .filter((p) => p !== REPLACED)
    .sort();
  if (paths.length === 0) throw new Unreadable(`${folder} holds no file to compare`);
  return new Map(await Promise.all(paths.map(async (p) => [p, sha256(await readFile(join(folder, p)))])));
}

const folderHash = (digests) => sha256([...digests].map(([path, digest]) => `${digest}  ${path}\n`).join(""));

async function compare(path) {
  const other = await folderAt(path);
  if ((await realpath(other)) === (await realpath(OWN))) throw new Unreadable(`${other} is this very folder, so there is nothing to compare`);
  const [ours, theirs] = await Promise.all([digestsOf(OWN), digestsOf(other)]);
  const all = [...new Set([...ours.keys(), ...theirs.keys()])].sort();
  const lines = all.flatMap((p) => {
    if (!ours.has(p)) return [`missing here: ${p}`];
    if (!theirs.has(p)) return [`extra here:   ${p}`];
    return ours.get(p) === theirs.get(p) ? [] : [`differs:      ${p}`];
  });
  if (lines.length === 0) {
    process.stdout.write(`design: in step with ${other}, ${all.length} files, ${folderHash(ours)}\n`);
    return 0;
  }
  process.stdout.write(`${lines.join("\n")}\ndesign: out of step with ${other}, ${lines.length} of ${all.length} files\n  here  ${folderHash(ours)}\n  there ${folderHash(theirs)}\n`);
  return 1;
}

async function main(args) {
  if (args.length !== 1 || (args[0].startsWith("-") && args[0] !== "--print")) {
    process.stderr.write(`${USAGE}\n`);
    return 2;
  }
  if (args[0] !== "--print") return compare(args[0]);
  process.stdout.write(`${folderHash(await digestsOf(OWN))}\n`);
  return 0;
}

try {
  process.exitCode = await main(process.argv.slice(2));
} catch (e) {
  process.stderr.write(`design: not compared: ${e instanceof Unreadable ? e.message : e.stack}\n`);
  process.exitCode = 2;
}
