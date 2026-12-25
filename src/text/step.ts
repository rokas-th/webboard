import type { StepId } from "../domain/model";
import { VIRTUAL_STEPS } from "../domain/steps";
import { T } from ".";

const SHOWN: ReadonlyMap<StepId, string> = new Map(Object.entries(T.names.virtualStep));

export const stepLabel = (s: { id: StepId; name: string }): string => {
  if (VIRTUAL_STEPS.get(s.id)?.n !== s.name) return s.name;
  const shown = SHOWN.get(s.id);
  if (shown === undefined) throw new Error(`Step ${s.id} has no shown name`);
  return shown;
};
