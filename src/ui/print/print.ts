import { call } from "../../services/ipc";
import type { DeviceInfo } from "../../store/registry";
import type { Orientation } from "./options";

export async function printNow(platform: DeviceInfo["platform"], orientation: Orientation): Promise<void> {
  switch (platform) {
    case "macos":
      await call<null>("print_window", { orientation });
      return;
    case "linux":
    case "windows":
      window.print();
      return;
    case "ios":
      throw new Error("Print is not offered on iOS");
    case "android":
      throw new Error("Print is not offered on Android");
  }
}
