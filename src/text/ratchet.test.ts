import ts from "typescript";
import { describe, expect, it } from "vitest";
import { ALLOWED, KEPT, WAITING } from "../test/ratchet";

const SOURCES = import.meta.glob<string>(["../**/*.tsx", "!../**/*.test.tsx", "!../test/**", "!../design/**", "!../text/**"], { query: "?raw", import: "default", eager: true });

const CODE = import.meta.glob<string>(["../**/*.{ts,tsx}", "!../**/*.test.{ts,tsx}", "!../**/*.d.ts", "!../test/**", "!../design/**", "!../probe/**", "!../text/**"], { query: "?raw", import: "default", eager: true });

const SHOWN_ATTRIBUTES: ReadonlySet<string> = new Set(["aria-label", "title", "placeholder"]);

const letters = (text: string): number => text.match(/\p{L}/gu)?.length ?? 0;

function lettersIn(e: ts.Expression): number {
  if (ts.isStringLiteralLike(e)) return letters(e.text);
  if (ts.isTemplateExpression(e)) return letters(e.head.text) + e.templateSpans.reduce((n, s) => n + letters(s.literal.text) + lettersIn(s.expression), 0);
  if (ts.isConditionalExpression(e)) return lettersIn(e.whenTrue) + lettersIn(e.whenFalse);
  if (ts.isParenthesizedExpression(e)) return lettersIn(e.expression);
  if (ts.isBinaryExpression(e)) {
    if (e.operatorToken.kind === ts.SyntaxKind.PlusToken) return lettersIn(e.left) + lettersIn(e.right);
    return e.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken || e.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ? lettersIn(e.right) : 0;
  }
  return 0;
}

function lettersOf(node: ts.Node): number {
  const own = ts.isJsxText(node)
    ? letters(node.text)
    : ts.isJsxExpression(node) && node.expression !== undefined && !ts.isJsxAttribute(node.parent)
      ? lettersIn(node.expression)
      : ts.isJsxAttribute(node) && node.initializer !== undefined && ts.isIdentifier(node.name) && SHOWN_ATTRIBUTES.has(node.name.text)
        ? ts.isStringLiteral(node.initializer)
          ? letters(node.initializer.text)
          : ts.isJsxExpression(node.initializer) && node.initializer.expression !== undefined
            ? lettersIn(node.initializer.expression)
            : 0
        : 0;
  let sum = own;
  ts.forEachChild(node, (child) => {
    sum += lettersOf(child);
  });
  return sum;
}

const count = (path: string, source: string): number => lettersOf(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX));

const FOR_DEVELOPERS: ReadonlySet<string> = new Set(["Error", "AppError", "TypeError", "console.error", "console.warn"]);

const KEYS: ReadonlySet<string> = new Set(["Enter", "Escape", "Tab", "Home", "End"]);

const OPENS_LIKE_A_LABEL = /^[^\p{L}]*\p{Lu}\p{Ll}+(?=$|[\s….,:;!?”’])/u;
const RUNS_LIKE_A_SENTENCE = /\p{L}{2,}[,.;:]? \p{L}+ \p{L}+/u;

const isWords = (text: string): boolean => !KEYS.has(text) && (OPENS_LIKE_A_LABEL.test(text) || RUNS_LIKE_A_SENTENCE.test(text));

const isClassName = (node: ts.Node): boolean => ts.isJsxAttribute(node) && ts.isIdentifier(node.name) && node.name.text === "className";

function wordsOf(node: ts.Node): string[] {
  if (ts.isTypeNode(node) || ts.isImportDeclaration(node) || ts.isExportDeclaration(node) || isClassName(node)) return [];
  if ((ts.isNewExpression(node) || ts.isCallExpression(node)) && FOR_DEVELOPERS.has(node.expression.getText())) return [];
  const own = ts.isStringLiteralLike(node) ? node.text : ts.isTemplateExpression(node) ? [node.head.text, ...node.templateSpans.map((s) => s.literal.text)].join("…") : "";
  const inner: string[] = [];
  ts.forEachChild(node, (child) => {
    inner.push(...wordsOf(child));
  });
  return isWords(own) ? [own, ...inner] : inner;
}

const words = (path: string, source: string): string[] => wordsOf(ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, path.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS));

const isWaiting = (path: string): boolean => WAITING.some((place) => path.startsWith(place));

const strings = new Map(
  Object.entries(CODE)
    .map(([path, source]): [string, readonly string[]] => [path.replace(/^\.\.\//, "src/"), words(path, source)])
    .filter(([, texts]) => texts.length > 0),
);

const found = new Map(
  Object.entries(SOURCES)
    .map(([path, source]): [string, number] => [path.replace(/^\.\.\//, "src/"), count(path, source)])
    .filter(([, n]) => n > 0),
);

describe("visible words in components", () => {
  it.each([
    ["const a = <p>Close it</p>;", 7],
    ['const a = <p className="close" title="Close">{1} – </p>;', 5],
    ['const a = <input aria-label={x === "abc" ? "On" : `Off ${n}`} placeholder={NAME} />;', 5],
    ['const a = <p>{open && "Open"}{T.close}</p>;', 4],
  ])("are counted in %s", (source, n) => {
    expect(count("a.tsx", source)).toBe(n);
  });

  it("only get fewer: words go into src/text, and a file that lost some gets its lower number", () => {
    expect(Object.fromEntries(found)).toEqual(ALLOWED);
  });
});

describe("visible words in constants", () => {
  it.each([
    ['export const UNDO = "Undo";', ["Undo"]],
    ['const OFF = " Haptics are off until WebBoard restarts.";', [" Haptics are off until WebBoard restarts."]],
    ["const line = (why: string): string => `Not saved: ${why} Try again.`;", ["Not saved: … Try again."]],
    ['throw new Refused("Pick a day.");', ["Pick a day."]],
    ['throw new Error("The list lost its box");', []],
    ['if (e.key === "Escape") close("scrim");', []],
    ['const a = <p className="banner bad removed banner" />;', []],
    ['const kind: "Task" | null = null;', []],
  ])("are found in %s", (source, texts) => {
    expect(words("a.tsx", source)).toEqual(texts);
  });

  it("are only in files that wait for their table, or that keep a known number of keys, stored labels and technical reasons", () => {
    expect(Object.fromEntries([...strings].filter(([path]) => !isWaiting(path)).map(([path, texts]) => [path, texts.length]))).toEqual(KEPT);
  });

  it("are still in every place that waits for its table", () => {
    expect(WAITING.filter((place) => ![...strings.keys(), ...found.keys()].some((path) => path.startsWith(place)))).toEqual([]);
  });
});
