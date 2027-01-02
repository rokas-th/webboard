import { createContext, useContext } from "react";
import type { ItemId } from "../../domain/model";
import type { ClickMark } from "../../design/ui/clickPair";
import type { PressKeys } from "../pick/picks";
import type { PickApi } from "../pick/usePicks";

export interface DetailApi {
  press(m: ClickMark, keys?: PressKeys): void;
  promote(id: ItemId): void;
  open(id: ItemId): void;
  choose(id: ItemId): boolean;
  rename(item?: ItemId): void;
  edit(item: ItemId): boolean;
  step(by: 1 | -1): void;
  order: readonly ItemId[];
  pick: PickApi | null;
}

export const DetailContext = createContext<DetailApi | null>(null);

export function useDetail(): DetailApi {
  const api = useContext(DetailContext);
  if (api === null) throw new Error("useDetail needs a DetailContext provider");
  return api;
}
