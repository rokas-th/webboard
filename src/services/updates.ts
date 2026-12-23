import { relaunch } from "@tauri-apps/plugin-process";
import { check as checkUpdate, type DownloadEvent } from "@tauri-apps/plugin-updater";
import { updateMessage, type InstallProgress } from "../store/updates";

export interface FoundUpdate {
  version: string;
  install(onProgress: (p: InstallProgress) => void): Promise<void>;
  download(onProgress: (p: InstallProgress) => void): Promise<void>;
  startInstaller(): Promise<void>;
}

const NO_ENTRY = /^None of the fallback platforms `\["[^"]+"(?:, "[^"]+")*\]` were found in the response `platforms` object$/;

export function progressTracker(onProgress: (p: InstallProgress) => void): (e: DownloadEvent) => void {
  let downloaded = 0;
  let total: number | null = null;
  return (e) => {
    if (e.event === "Finished") {
      onProgress({ t: "installing" });
      return;
    }
    if (e.event === "Started") {
      downloaded = 0;
      total = e.data.contentLength ?? null;
    } else {
      downloaded += e.data.chunkLength;
    }
    onProgress({ t: "downloading", downloaded, total });
  };
}

export async function check(): Promise<FoundUpdate | "unpublished" | null> {
  const update = await checkUpdate().catch((e: unknown) => {
    if (NO_ENTRY.test(updateMessage(e))) return "unpublished" as const;
    throw e;
  });
  if (update === null || update === "unpublished") return update;
  return {
    version: update.version,
    install: (onProgress) => update.downloadAndInstall(progressTracker(onProgress)),
    download: (onProgress) => update.download(progressTracker(onProgress)),
    startInstaller: () => update.install(),
  };
}

export function restart(): Promise<void> {
  return relaunch();
}
