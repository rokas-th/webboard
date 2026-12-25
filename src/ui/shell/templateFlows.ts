import { useCallback, useSyncExternalStore, type Dispatch, type SetStateAction } from "react";
import { Refused } from "../../actions/intents";
import type { ItemId, PlanId } from "../../domain/model";
import { AppError } from "../../services/ipc";
import { copyRefusal, liveItems, type CopySource } from "../../store/copyPlan";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { templatePlan, type Template, type TemplateId, type TemplatesState } from "../../store/templates";
import { toast, toastWithAction } from "../../design/ui/Toast";
import { UNDO } from "../run";
import { TEMPLATE_TEXT } from "./copyText";
import { toastError } from "../common/toastError";

export interface TemplateAsk {
  from: "template";
  id: TemplateId;
  name: string;
  before: PlanId | null;
}

export interface SaveAsk {
  id: PlanId;
  name: string;
}

const say = (e: unknown): void => {
  if (!(e instanceof AppError || e instanceof Refused)) throw e;
  toastError(e);
};

export function useTemplates(registry: Registry): TemplatesState {
  const { templates } = registry;
  const subscribe = useCallback((cb: () => void) => templates.subscribe(cb), [templates]);
  return useSyncExternalStore(subscribe, () => templates.state());
}

export const templateList = (state: TemplatesState): readonly Template[] => (state.k === "ready" ? state.list : []);

export type AskState<T> = [T | null, Dispatch<SetStateAction<T | null>>];

export function askTemplate(registry: Registry, id: TemplateId, before: PlanId | null): TemplateAsk | null {
  const template = templateList(registry.templates.state()).find((t) => t.id === id);
  if (template === undefined) throw new Error(`Templates: no template ${id} to start a plan from`);
  try {
    templatePlan(template);
  } catch (e) {
    say(e);
    return null;
  }
  return { from: "template", id, name: template.name, before };
}

export function askSave(registry: Registry, session: PlanSession): SaveAsk | null {
  const view = session.view();
  const state = registry.templates.state();
  const refused = state.k === "failed" ? state.message : copyRefusal(view);
  if (refused !== null) {
    toast(refused, "bad");
    return null;
  }
  return { id: view.plan.id, name: view.plan.name };
}

export function sourceOf(session: PlanSession): CopySource {
  const { plan } = session.view();
  return { plan, notes: new Map(liveItems(plan).map((id): [ItemId, string] => [id, session.note(id).toString()])) };
}

export async function deleteTemplate(registry: Registry, id: TemplateId): Promise<boolean> {
  try {
    const { template, at } = await registry.templates.remove(id);
    const putBack = (): void => void registry.templates.putBack(template, at).catch(say);
    toastWithAction(TEMPLATE_TEXT.deleted(template.name), { label: UNDO, run: putBack }, () => undefined);
    return true;
  } catch (e) {
    say(e);
    return false;
  }
}

export function announceSaved(registry: Registry, template: Template): void {
  const undo = async (): Promise<void> => {
    try {
      await registry.templates.remove(template.id);
    } catch (e) {
      say(e);
      return;
    }
    toast(TEMPLATE_TEXT.deleted(template.name));
  };
  toastWithAction(TEMPLATE_TEXT.saved(template.name), { label: UNDO, run: () => void undo() }, () => undefined);
}

export async function startNewList(registry: Registry): Promise<void> {
  try {
    await registry.templates.setAside();
  } catch (e) {
    say(e);
  }
}
