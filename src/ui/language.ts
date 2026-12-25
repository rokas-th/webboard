import { toast } from "../design/ui/Toast";
import { T } from "../text";
import type { AppError } from "../services/appError";
import { errorSaid } from "../services/errorSaid";
import { callNull } from "../services/ipc";
import { LANGUAGE_KEY, parseLanguage, type Boot, type LangChoice } from "../text/lang";
import { detailsOf } from "./common/errorText";

export interface LanguageWorld {
  flush(): Promise<void>;
  settingsError(): AppError | null;
  reload(): void;
}

export function storedLanguage(storage: Pick<Storage, "getItem">): LangChoice {
  const raw = storage.getItem(LANGUAGE_KEY);
  if (raw === null) return "system";
  const choice = parseLanguage(raw);
  if (choice === null) throw new Error(`Settings: the saved language is ${raw}, which WebBoard removes at its start`);
  return choice;
}

export function saveLanguage(storage: Pick<Storage, "setItem">, choice: LangChoice): void {
  storage.setItem(LANGUAGE_KEY, JSON.stringify({ v: 1, at: choice }));
}

export async function changeLanguage(world: LanguageWorld, storage: Pick<Storage, "setItem">, choice: LangChoice): Promise<void> {
  await world.flush();
  const unsaved = world.settingsError();
  if (unsaved !== null) throw unsaved;
  saveLanguage(storage, choice);
  world.reload();
}

export function startLanguage(boot: Boot, storage: () => Pick<Storage, "removeItem">, page: HTMLElement, root: HTMLElement): void {
  page.lang = boot.lang;
  try {
    if (boot.failure !== null) throw boot.failure.cause;
    if (!boot.unreadable) return;
    storage().removeItem(LANGUAGE_KEY);
  } catch (e) {
    root.textContent = T.language.failed(e instanceof Error ? e.message : String(e));
    throw e;
  }
  toast(T.language.unreadable, "bad");
}

export async function tellLanguage(lang: Boot["lang"]): Promise<void> {
  try {
    await callNull("ui_language", { lang });
  } catch (e) {
    console.error(e);
    toast(T.language.nativeKept(errorSaid(e).text), "bad", detailsOf(e));
  }
}
