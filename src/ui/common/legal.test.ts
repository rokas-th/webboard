import { describe, expect, it } from "vitest";
import { LEGAL_URLS, SUBSCRIPTIONS_ADDRESS } from "./legal";

const CAPABILITIES = import.meta.glob<string>("/src-tauri/capabilities/*.json", { query: "?raw", import: "default", eager: true });

const openerOf = (text: string): unknown[] => {
  const { permissions } = JSON.parse(text) as { permissions: unknown[] };
  return permissions.filter((p) => JSON.stringify(p).includes("opener:"));
};

describe("the addresses WebBoard opens", () => {
  it("are the privacy page and Apple's subscriptions, with no terms yet", () => {
    expect([LEGAL_URLS, SUBSCRIPTIONS_ADDRESS]).toEqual([{ privacy: "https://rokass.org/en/webboard/privacy/", terms: null }, "https://apps.apple.com/account/subscriptions"]);
  });

  it("are the only ones each build's capability allows", () => {
    expect(Object.keys(CAPABILITIES).map((p) => p.replace(/^.*\//, "")).sort()).toEqual(["android.json", "default.json", "dev-copy.json", "ios.json", "packaged.json", "store.json", "windows.json"]);
    for (const [path, text] of Object.entries(CAPABILITIES)) {
      const apple = path.endsWith("/android.json") ? [] : [{ url: SUBSCRIPTIONS_ADDRESS }];
      expect(openerOf(text), path).toEqual([{ identifier: "opener:allow-open-url", allow: [{ url: LEGAL_URLS.privacy }, ...apple] }]);
    }
  });
});
