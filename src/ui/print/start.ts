import { flushSync } from "react-dom";
import { AppError } from "../../services/ipc";
import type { DeviceInfo } from "../../store/registry";
import type { PrintOptions } from "./options";
import { printNow } from "./print";
import { toastError } from "../common/toastError";

export async function startPrint(platform: DeviceInfo["platform"], options: PrintOptions, setPrinting: (options: PrintOptions | null) => void): Promise<void> {
  flushSync(() => setPrinting(options));
  try {
    await printNow(platform, options.orientation);
  } catch (e) {
    setPrinting(null);
    if (!(e instanceof AppError)) throw e;
    toastError(e);
  }
}
