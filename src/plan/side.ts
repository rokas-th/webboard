import type { IsoDate } from "../domain/dates";
import { logDate, logDateText, type LogDate } from "../domain/logDate";
import type { DeviceId } from "../log/types";

export interface SideDevice {
  id: DeviceId;
  name: string | null;
  earlier: boolean;
}

export type SideSay =
  | { k: "devices"; of: readonly SideDevice[] }
  | { k: "action"; lbl: string }
  | { k: "start"; item: string; start: IsoDate | null; moves: number };

export const sideStart = (start: IsoDate | null): LogDate | null => (start === null ? null : logDate(start, start));

export const devicesText = (of: readonly SideDevice[]): string =>
  of.map((d) => `${d.name ?? `Device ${d.id.slice(0, 4)}`}${d.earlier ? " — earlier copy" : ""}`).join(" + ");

export function startText(item: string, start: LogDate | null, moves: number): string {
  const head = start === null ? `“${item}” has no start` : `“${item}” starts ${logDateText(start)}`;
  return moves === 0 ? head : moves === 1 ? `${head}, 1 item moves` : `${head}, ${moves} items move`;
}

export function sideLabel(said: SideSay): string {
  switch (said.k) {
    case "devices":
      return devicesText(said.of);
    case "action":
      return said.lbl;
    case "start":
      return startText(said.item, sideStart(said.start), said.moves);
  }
}
