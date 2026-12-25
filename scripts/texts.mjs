import { readdirSync, readFileSync, realpathSync } from "node:fs";
import { join, relative, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import ts from "typescript";

const USAGE = "Usage: scripts/texts.mjs <from> [<to>]";

const HOLE = "{}";

class ArgError extends Error {}

export const isRead = (path) =>
  /^src\/.*\.tsx?$/.test(path) && !/\.test\.tsx?$/.test(path) && !path.endsWith(".d.ts") && !path.startsWith("src/test/") && !path.startsWith("src/text/de/");

const jsxText = (raw) => {
  const lines = raw.split(/\r?\n/);
  return lines
    .map((line, i) => {
      const from = i === 0 ? line : line.replace(/^[ \t]+/, "");
      return i === lines.length - 1 ? from : from.replace(/[ \t]+$/, "");
    })
    .filter((line) => line !== "")
    .join(" ");
};

const inJsx = (child) => {
  if (ts.isJsxText(child)) return jsxText(child.text);
  if (child.expression === undefined) return "";
  return ts.isStringLiteralLike(child.expression) ? child.expression.text : HOLE;
};

const jsxRuns = (children) => {
  const runs = children.reduce(
    (all, child) => {
      if (!ts.isJsxText(child) && !ts.isJsxExpression(child)) return [...all, []];
      return [...all.slice(0, -1), [...all[all.length - 1], child]];
    },
    [[]],
  );
  return runs.filter((run) => run.some(ts.isJsxText)).map((run) => run.map(inJsx).join(""));
};

const isModuleName = (node) => {
  const { parent } = node;
  if (ts.isImportDeclaration(parent) || ts.isExportDeclaration(parent) || ts.isExternalModuleReference(parent)) return true;
  return ts.isCallExpression(parent) && parent.expression.kind === ts.SyntaxKind.ImportKeyword;
};

const isJoined = (node) => ts.isJsxExpression(node.parent) && (ts.isJsxElement(node.parent.parent) || ts.isJsxFragment(node.parent.parent)) && node.parent.parent.children.some((c) => ts.isJsxText(c) && jsxText(c.text) !== "");

export function textsOf(path, source) {
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const [broken] = file.parseDiagnostics;
  if (broken !== undefined) throw new Error(`${path} cannot be read: ${ts.flattenDiagnosticMessageText(broken.messageText, " ")}`);
  const found = [];
  const visit = (node) => {
    if (ts.isTypeNode(node)) return;
    if (ts.isStringLiteralLike(node) && !isModuleName(node) && !isJoined(node)) found.push(node.text);
    if (ts.isTemplateExpression(node)) found.push([node.head.text, ...node.templateSpans.map((s) => HOLE + s.literal.text)].join(""));
    if (ts.isJsxElement(node) || ts.isJsxFragment(node)) found.push(...jsxRuns(node.children));
    ts.forEachChild(node, visit);
  };
  visit(file);
  return found.filter((text) => text !== "" && text !== HOLE);
}

const placed = (files) =>
  [...files].reduce((at, [path, texts]) => {
    [...new Set(texts)].forEach((text) => at.set(text, [...(at.get(text) ?? []), path]));
    return at;
  }, new Map());

const missingFrom = (these, those) =>
  [...these]
    .filter(([text]) => !those.has(text))
    .map(([text, paths]) => [text, [...paths].sort()])
    .sort(([a], [b]) => (a < b ? -1 : 1));

export function changes(from, to) {
  const before = placed(from);
  const after = placed(to);
  return { gone: missingFrom(before, after), fresh: missingFrom(after, before) };
}

const git = (args, input) => {
  const r = spawnSync("git", args, { input, maxBuffer: 1 << 30 });
  if (r.error !== undefined) throw r.error;
  if (r.status !== 0) throw new Error(r.stderr.toString("utf8").trim());
  return r.stdout;
};

const blobsOf = (ref, paths) => {
  const out = git(["cat-file", "--batch"], paths.map((path) => `${ref}:${path}\n`).join(""));
  let at = 0;
  return paths.map((path) => {
    const end = out.indexOf(10, at);
    const head = out.toString("utf8", at, end);
    const size = Number(/ blob (\d+)$/.exec(head)?.[1] ?? Number.NaN);
    if (Number.isNaN(size)) throw new Error(`git cannot read ${path} at ${ref}: ${head}`);
    at = end + 1 + size + 1;
    return [path, out.toString("utf8", end + 1, end + 1 + size)];
  });
};

const committed = (ref) => {
  const paths = git(["ls-tree", "-r", "-z", "--full-tree", "--name-only", ref, "src/"]).toString("utf8").split("\0").filter(isRead);
  return blobsOf(ref, paths);
};

const working = () => {
  const root = git(["rev-parse", "--show-toplevel"]).toString("utf8").replace(/\n$/, "");
  return readdirSync(join(root, "src"), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(root, join(entry.parentPath, entry.name)).split(sep).join("/"))
    .filter(isRead)
    .map((path) => [path, readFileSync(join(root, path), "utf8")]);
};

const textsIn = (sources) => new Map(sources.map(([path, source]) => [path, textsOf(path, source)]));

const lines = (word, texts) => texts.map(([text, paths]) => `${word.padEnd(5)} ${JSON.stringify(text)}  ${paths.join(", ")}`);

function main(argv) {
  if (argv.length < 1 || argv.length > 2) throw new ArgError(USAGE);
  const [from, to] = argv;
  const { gone, fresh } = changes(textsIn(committed(from)), textsIn(to === undefined ? working() : committed(to)));
  const said = [...lines("gone", gone), ...lines("new", fresh)];
  console.log(said.length === 0 ? "No text is gone and none is new." : said.join("\n"));
  return said.length === 0 ? 0 : 1;
}

if (process.argv[1] !== undefined && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (e) {
    console.error(e instanceof ArgError ? e.message : (e instanceof Error ? (e.stack ?? e.message) : String(e)));
    process.exitCode = 2;
  }
}
