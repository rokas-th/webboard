import { onBackButtonPress } from "@tauri-apps/api/app";
import { readPlatform } from "../platform";
import { AppError, callNull } from "./ipc";

export async function listenForBack(onPress: () => void): Promise<void> {
  const { os } = readPlatform(window);
  if (os !== "android") throw new AppError("back.platform", `Back was asked for on ${os}, where only Android has it`);
  try {
    await onBackButtonPress(() => onPress());
  } catch (e) {
    throw new AppError("back.listen", `The Back button does not work until WebBoard restarts: ${e instanceof Error ? e.message : String(e)}`, e);
  }
}

export const leaveApp = (): Promise<void> => callNull("leave_app");
