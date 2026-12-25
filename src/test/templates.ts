import type { ItemId } from "../domain/model";
import { liveItems } from "../store/copyPlan";
import { templateFrom, TemplateStore, type Template, type TemplateId } from "../store/templates";
import { testSession, type SeedItem, type TestSessionOpts } from "./session";
import { tauri } from "./tauriMock";

export interface TemplateDisk {
  file: unknown;
  aside: unknown[];
  refuse: { code: string; message: string } | null;
}

export async function savedTemplate(id: TemplateId, name: string, seed: readonly SeedItem[], opts: TestSessionOpts = {}): Promise<Template> {
  const t = await testSession(seed, opts);
  const { plan } = t.session.view();
  const notes = new Map(liveItems(plan).map((item): [ItemId, string] => [item, t.session.note(item).toString()]));
  await t.session.close();
  return { ...templateFrom({ plan, notes }, name, 1000), id };
}

const stored = (raw: unknown): unknown => JSON.parse(JSON.stringify(raw));

export function templatesOnDisk(list: readonly unknown[]): TemplateDisk {
  const disk: TemplateDisk = { file: stored({ v: 1, templates: list }), aside: [], refuse: null };
  const open = (): void => {
    if (disk.refuse !== null) throw disk.refuse;
  };
  tauri.answers.templates_read = () => stored(disk.file);
  tauri.answers.templates_write = (args) => {
    open();
    if (args === undefined || args instanceof Uint8Array || args instanceof ArrayBuffer || Array.isArray(args) || !("templates" in args)) throw new Error("templates_write without templates");
    disk.file = stored(args.templates);
    return null;
  };
  tauri.answers.templates_reset = () => {
    open();
    disk.aside.push(disk.file);
    disk.file = null;
    return null;
  };
  return disk;
}

export async function templatesReady(list: readonly unknown[]): Promise<TemplateStore> {
  templatesOnDisk(list);
  const store = new TemplateStore();
  await store.load();
  return store;
}

export function namesOnDisk(disk: TemplateDisk): string[] {
  const { file } = disk;
  if (typeof file !== "object" || file === null || !("templates" in file) || !Array.isArray(file.templates)) throw new Error("no templates on the disk");
  return file.templates.map((t: { name: string }) => t.name);
}
