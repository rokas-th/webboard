import { describe, expect, it, vi } from "vitest";
import type { DownloadEvent } from "@tauri-apps/plugin-updater";
import type { InstallProgress } from "../store/updates";
import type { FoundUpdate } from "./updates";

const plugin = vi.hoisted(() => ({
  check: vi.fn<() => Promise<unknown>>(),
  relaunch: vi.fn<() => Promise<void>>(),
}));

vi.mock("@tauri-apps/plugin-updater", () => ({ check: plugin.check }));
vi.mock("@tauri-apps/plugin-process", () => ({ relaunch: plugin.relaunch }));

const { check, progressTracker, restart } = await import("./updates");

describe("progressTracker", () => {
  it("adds chunks to the size the download started with, then reports installing", () => {
    const seen: InstallProgress[] = [];
    const on = progressTracker((p) => seen.push(p));
    const events: DownloadEvent[] = [
      { event: "Started", data: { contentLength: 1000 } },
      { event: "Progress", data: { chunkLength: 400 } },
      { event: "Progress", data: { chunkLength: 600 } },
      { event: "Finished" },
    ];
    events.forEach(on);
    expect(seen).toEqual([
      { t: "downloading", downloaded: 0, total: 1000 },
      { t: "downloading", downloaded: 400, total: 1000 },
      { t: "downloading", downloaded: 1000, total: 1000 },
      { t: "installing" },
    ]);
  });

  it("an unknown size stays unknown", () => {
    const seen: InstallProgress[] = [];
    const on = progressTracker((p) => seen.push(p));
    on({ event: "Started", data: {} });
    on({ event: "Progress", data: { chunkLength: 10 } });
    expect(seen).toEqual([
      { t: "downloading", downloaded: 0, total: null },
      { t: "downloading", downloaded: 10, total: null },
    ]);
  });
});

const offered = async (): Promise<FoundUpdate> => {
  const found = await check();
  if (found === null || found === "unpublished") throw new Error(`check() found ${String(found)}`);
  return found;
};

describe("check and restart", () => {
  const NO_ENTRY = 'None of the fallback platforms `["windows-x86_64-nsis", "windows-x86_64"]` were found in the response `platforms` object';

  it("a release without an entry for this platform is unpublished", async () => {
    plugin.check.mockRejectedValueOnce(NO_ENTRY);
    expect(await check()).toBe("unpublished");
    plugin.check.mockRejectedValueOnce('None of the fallback platforms `["windows-x86_64"]` were found in the response `platforms` object');
    expect(await check()).toBe("unpublished");
  });

  it.each([
    "Could not fetch a valid release JSON from the remote",
    "the platform `windows-x86_64` was not found in the response `platforms` object",
    "Unsupported OS, expected one of `linux`, `darwin` or `windows`.",
    "None of the fallback platforms `[]` were found in the response `platforms` object",
    `error decoding response body: ${NO_ENTRY}`,
  ])("any other rejection stays a failure: %s", async (message) => {
    plugin.check.mockRejectedValueOnce(message);
    await expect(check()).rejects.toBe(message);
  });

  it("no update is null", async () => {
    plugin.check.mockResolvedValueOnce(null);
    expect(await check()).toBeNull();
  });

  it("an update carries its version and installs through downloadAndInstall", async () => {
    const downloadAndInstall = vi.fn(async (on: (e: DownloadEvent) => void) => {
      on({ event: "Started", data: { contentLength: 4 } });
      on({ event: "Finished" });
    });
    plugin.check.mockResolvedValueOnce({ version: "0.2.0", downloadAndInstall });
    const found = await offered();
    expect(found.version).toBe("0.2.0");
    const seen: InstallProgress[] = [];
    await found.install((p) => seen.push(p));
    expect(downloadAndInstall).toHaveBeenCalledTimes(1);
    expect(seen).toEqual([{ t: "downloading", downloaded: 0, total: 4 }, { t: "installing" }]);
  });

  it("an update downloads and starts its installer as two steps", async () => {
    const download = vi.fn(async (on: (e: DownloadEvent) => void) => {
      on({ event: "Started", data: { contentLength: 4 } });
      on({ event: "Finished" });
    });
    const install = vi.fn(async () => undefined);
    plugin.check.mockResolvedValueOnce({ version: "0.2.0", download, install });
    const found = await offered();
    const seen: InstallProgress[] = [];
    await found.download((p) => seen.push(p));
    expect(seen).toEqual([{ t: "downloading", downloaded: 0, total: 4 }, { t: "installing" }]);
    expect(install).not.toHaveBeenCalled();
    await found.startInstaller();
    expect([download.mock.calls.length, install.mock.calls.length]).toEqual([1, 1]);
  });

  it("errors propagate unchanged", async () => {
    plugin.check.mockRejectedValueOnce("Could not fetch a valid release JSON from the remote");
    await expect(check()).rejects.toBe("Could not fetch a valid release JSON from the remote");
    const failure = new Error("relaunch failed");
    plugin.relaunch.mockRejectedValueOnce(failure);
    await expect(restart()).rejects.toBe(failure);
  });
});
