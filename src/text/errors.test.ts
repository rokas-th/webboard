import { describe, expect, it } from "vitest";
import share from "../../crates/webboard-core/src/share.rs?raw";
import auth from "../../server/src/auth.ts?raw";
import { INTERNAL_CODES } from "../test/internalCodes";
import { ACCOUNT_ENDING, BY_CODE, errors as de, NO_SHARE_KEY } from "./de/errors";
import { errors as en } from "./en/errors";

const HELPERS = /(?:CommandError|SyncError|ShareError)::new\(\s*&?"([a-z]+\.[a-z_]+)"/g;
const QUOTED = /"([a-z]+\.[a-z_]+)"/g;
const THROWN = /new AppError\(\s*"([a-z]+\.[a-z_]+)"/g;

const AREAS: ReadonlySet<string> = new Set([
  "alert", "app", "appearance", "back", "device", "file", "haptic", "holidays", "keychain", "leave", "licence", "menu", "print", "probe", "settings", "share", "store", "sync", "tabbar", "templates",
]);
const FILE_NAMES = /\.(rs|json|toml|js|log|txt|bin|swift|kt|html|css|png|properties|bak|tmp)$/;

const NATIVE = import.meta.glob<string>(
  ["/src-tauri/src/**/*.rs", "/crates/*/src/**/*.rs", "/crates/suite-store/swift/Sources/**/*.swift", "/src-tauri/gen/android/app/src/main/java/**/*.kt"],
  { query: "?raw", import: "default", eager: true },
);

const PAGE = import.meta.glob<string>(["/src/**/*.{ts,tsx}", "!/src/**/*.test.{ts,tsx}", "!/src/test/**", "!/src/probe/**"], { query: "?raw", import: "default", eager: true });

const withoutTests = (text: string): string => text.split("#[cfg(test)]\nmod tests")[0];

const codesIn = (files: Readonly<Record<string, string>>, find: RegExp): string[] => Object.values(files).flatMap((text) => [...withoutTests(text).matchAll(find)].map((m) => m[1]));

const isCode = (code: string): boolean => AREAS.has(code.split(".")[0]) && !FILE_NAMES.test(code);

const native = new Set([...codesIn(NATIVE, HELPERS), ...codesIn(NATIVE, QUOTED).filter(isCode)]);
const thrown = new Set(codesIn(PAGE, THROWN));

const listed: ReadonlySet<string> = new Set(Object.keys(BY_CODE));

const unknown = (codes: ReadonlySet<string>): string[] => [...codes].filter((code) => !listed.has(code) && !INTERNAL_CODES.has(code)).sort();

describe("the codes of errors", () => {
  it("are found in the native and the page sources", () => {
    expect(["store.io", "sync.rate_limited", "share.untold", "licence.unverified", "holidays.parse"].filter((code) => !native.has(code))).toEqual([]);
    expect(["link.failed", "settings.corrupt", "ipc.shape"].filter((code) => !thrown.has(code))).toEqual([]);
  });

  it("have a German sentence or are for developers", () => {
    expect(unknown(native)).toEqual([]);
    expect(unknown(thrown)).toEqual([]);
  });

  it("are listed only while a source uses them", () => {
    const used = new Set([...native, ...thrown]);
    expect([...Object.keys(BY_CODE), ...INTERNAL_CODES].filter((code) => !used.has(code))).toEqual([]);
    expect(Object.keys(BY_CODE).filter((code) => INTERNAL_CODES.has(code))).toEqual([]);
  });
});

describe("the sentence of a code", () => {
  const say = (code: string, message = "Disk full."): string => de.byCode(code, message);

  it("is the message itself in English", () => {
    expect([...Object.keys(BY_CODE), "some.thing"].filter((code) => en.byCode(code, "Disk full.") !== "Disk full.")).toEqual([]);
  });

  it("keeps to the German rules", () => {
    const said = Object.keys(BY_CODE).map((code) => say(code));
    expect(said.filter((text) => /ß|[“”„"]|«\s|\s»/.test(text) || /(^|[^\p{L}])(du|dich|dir|dein\p{L}*|euch|euer|eure\p{L}*)(?=$|[^\p{L}])/iu.test(text) || !/\.$/.test(text))).toEqual([]);
  });

  it("keeps the minutes a server asks for", () => {
    expect([1, 12].map((n) => say("sync.rate_limited", `Too many requests. Try again in ${n} minute${n === 1 ? "" : "s"}.`))).toEqual([
      "Der Sync-Server bittet um eine Pause. Versuchen Sie es in 1 Minute erneut.",
      "Der Sync-Server bittet um eine Pause. Versuchen Sie es in 12 Minuten erneut.",
    ]);
    expect(say("sync.rate_limited", "Slow down.")).toBe("Der Sync-Server bittet um eine Pause. WebBoard versucht es wieder.");
    expect(say("share.pending", "Still cleaning up. Try again later.")).toBe("Der Sync-Server räumt eine frühere Freigabe dieses Plans noch auf. Versuchen Sie es später erneut.");
  });

  it("tells a deleted account from a deleted plan by the message of the server", () => {
    expect(auth).toContain(`message: '${ACCOUNT_ENDING}'`);
    expect(["sync.gone", "share.plan_gone"].map((code) => say(code, ACCOUNT_ENDING))).toEqual(["Dieses Sync-Konto wird gelöscht.", "Dieses Sync-Konto wird gelöscht."]);
    expect(["sync.gone", "share.plan_gone"].map((code) => say(code, "This plan was deleted forever on another device."))).toEqual([
      "Dieser Plan wurde auf einem anderen Gerät endgültig gelöscht.",
      "Dieser Plan wurde endgültig gelöscht.",
    ]);
  });

  it("tells the missing key of a shared plan from the missing key of the own space", () => {
    expect(share).toContain(`const MISSING: &str =\n    "${NO_SHARE_KEY}";`);
    expect(say("keychain.missing", NO_SHARE_KEY)).toBe("Auf diesem Gerät fehlt der Schlüssel für den geteilten Plan. Bitten Sie die Besitzerin oder den Besitzer um eine neue Einladung.");
    expect(say("keychain.missing", "This device has no sync key. Join the space again with a pairing code.")).toBe(
      "Auf diesem Gerät fehlt der Schlüssel für die Synchronisierung. Verbinden Sie das Gerät mit einem neuen Code.",
    );
  });

  it("does not call damaged data a plan, because the code also stands for a plan list", () => {
    expect(say("store.corrupt", "ix-sp1: a record is damaged")).toBe("Daten, die WebBoard auf diesem Gerät gespeichert hat, sind beschädigt.");
    expect([de.damagedList("local: a record is damaged"), en.damagedList("local: a record is damaged")]).toEqual(["Die Planliste auf diesem Gerät ist beschädigt.", "local: a record is damaged"]);
  });

  it("calls the code of a new device by one name", () => {
    expect(say("licence.held_elsewhere")).toContain("geben Sie den Kopplungscode hier ein");
    expect(Object.keys(BY_CODE).filter((code) => /Verbindungscode/.test(say(code)))).toEqual([]);
  });

  it("names an unknown code and keeps its message", () => {
    expect([say("some.thing"), say("toString")]).toEqual(["Unerwarteter Fehler (some.thing): Disk full.", "Unerwarteter Fehler (toString): Disk full."]);
  });
});
