import { openUrl } from "@tauri-apps/plugin-opener";
import { AppError } from "./ipc";

export async function openLink(url: string): Promise<void> {
  try {
    await openUrl(url);
  } catch (e) {
    throw new AppError("link.failed", `${url} could not be opened: ${e instanceof Error ? e.message : String(e)}`, e);
  }
}
