import { beforeEach, describe, expect, it, vi } from "vitest";
import { openLink } from "./links";

const opener = vi.hoisted(() => ({ openUrl: vi.fn<(url: string) => Promise<void>>() }));

vi.mock("@tauri-apps/plugin-opener", () => ({ openUrl: opener.openUrl }));

const URL = "https://example.org/privacy/";

beforeEach(() => {
  opener.openUrl.mockReset();
});

describe("openLink", () => {
  it("hands the address to the opener and nothing else", async () => {
    opener.openUrl.mockResolvedValue();
    await expect(openLink(URL)).resolves.toBeUndefined();
    expect(opener.openUrl.mock.calls).toEqual([[URL]]);
  });

  it.each([
    ["the plugin's text", "Not allowed to open url", "Not allowed to open url"],
    ["an Error", new Error("no browser"), "no browser"],
  ])("names the address when the opener refuses with %s", async (_, thrown, said) => {
    opener.openUrl.mockRejectedValue(thrown);
    await expect(openLink(URL)).rejects.toMatchObject({ name: "AppError", code: "link.failed", message: `${URL} could not be opened: ${said}`, cause: thrown });
  });
});
