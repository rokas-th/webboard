import type { DeviceId } from "../log/types";
import { T } from "../text";
import { sayLabel, type Label } from "./logLabel";

export { fmtShort } from "../domain/dates";

export const { quoted: q, items, workingDays, former: formerText, imported: importedToast, importedPlan: importedPlanToast, sentence, refusal } = T.actions;

export const deviceName = (devices: ReadonlyMap<DeviceId, string>, id: DeviceId): string => devices.get(id) ?? T.actions.unnamedDevice(id.slice(0, 4));

export const toastOf = (label: string, sentences: readonly string[]): string =>
  label + "." + sentences.map((s) => " " + s).join("");

export const labelToast = (label: Label, sentences: readonly string[]): string => toastOf(sayLabel(label, T.actions.label), sentences);
