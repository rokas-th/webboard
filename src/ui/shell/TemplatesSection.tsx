import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { createPortal } from "react-dom";
import type { Registry } from "../../store/registry";
import type { Template, TemplateId, TemplatesState } from "../../store/templates";
import { inFlight } from "../../design/ui/inFlight";
import type { PickRow } from "../common/ContextMenu";
import { pointBelowEnd, usePickMenu } from "../common/pickMenu";
import { TEMPLATE_TEXT } from "./copyText";
import { deleteTemplate, startNewList, useTemplates } from "./templateFlows";
import { RenameTemplateDialog } from "./TemplateNameDialog";

const MENU = TEMPLATE_TEXT.menu;

const row = (id: string, title: string): PickRow => ({ id, title, checked: false, checkable: false });

const ROWS: readonly PickRow[] = [row("rename", TEMPLATE_TEXT.rename), row("delete", TEMPLATE_TEXT.remove)];

function useHandOver(root: RefObject<HTMLElement | null>, state: TemplatesState): { leave(index: number): void; stay(): void } {
  const leaving = useRef<{ index: number; state: TemplatesState } | null>(null);
  useLayoutEffect(() => {
    const l = leaving.current;
    if (l === null || l.state === state) return;
    leaving.current = null;
    const here = document.activeElement;
    if (here !== null && here !== document.body) return;
    const nav = root.current;
    if (nav === null) throw new Error("Templates: handing the focus on without the plan list");
    const rows = [...nav.querySelectorAll<HTMLElement>("[data-template] .entry-open")];
    const to = rows[Math.min(l.index, rows.length - 1)] ?? nav.querySelector<HTMLElement>(".templates-again") ?? nav.querySelector<HTMLElement>(".new-plan");
    if (to === null) throw new Error("Templates: the plan list has no button to take the focus");
    to.focus();
  }, [root, state]);
  return {
    leave: (index) => {
      leaving.current = { index, state };
    },
    stay: () => {
      leaving.current = null;
    },
  };
}

function Trouble(p: { registry: Registry; message: string; canReset: boolean; onLeave(): void }) {
  const [pending, setPending] = useState(false);
  const trying = (run: () => Promise<void>) => (): void => {
    setPending(true);
    p.onLeave();
    void run().finally(() => setPending(false));
  };
  return (
    <div className="templates-trouble">
      <p className="bad" role="status">
        {p.message}
      </p>
      <div className="entry-actions">
        <button type="button" className="button-small templates-again" {...inFlight(pending, trying(() => p.registry.templates.load()))}>
          {TEMPLATE_TEXT.retry}
        </button>
        {p.canReset && (
          <button type="button" className="button-small" {...inFlight(pending, trying(() => startNewList(p.registry)))}>
            {TEMPLATE_TEXT.startNew}
          </button>
        )}
      </div>
      {p.canReset && <p>{TEMPLATE_TEXT.fileKept}</p>}
    </div>
  );
}

export function TemplatesSection(p: { registry: Registry; root: RefObject<HTMLElement | null>; frame: "dialog" | "sheet"; onUse(id: TemplateId): void }) {
  const state = useTemplates(p.registry);
  const menu = usePickMenu(MENU);
  const [renaming, setRenaming] = useState<Template | null>(null);
  const { leave, stay } = useHandOver(p.root, state);
  if (state.k === "loading" || (state.k === "ready" && state.list.length === 0)) return null;

  const remove = async (t: Template, index: number): Promise<void> => {
    leave(index);
    if (!(await deleteTemplate(p.registry, t.id))) stay();
  };
  const chosen = (t: Template, index: number, button: HTMLElement) => (id: string): void => {
    button.focus();
    if (id === "rename") setRenaming(t);
    else if (id === "delete") void remove(t, index);
    else throw new Error(`${MENU}: no row ${id}`);
  };
  return (
    <section className="templates" aria-label={TEMPLATE_TEXT.heading}>
      <div className="group-title">{TEMPLATE_TEXT.heading}</div>
      {state.k === "failed" ? (
        <Trouble registry={p.registry} message={state.message} canReset={state.canReset} onLeave={() => leave(0)} />
      ) : (
        <ul className="entries">
          {state.list.map((t, index) => (
            <li key={t.id} className="entry entry-template" data-template={t.id}>
              <button type="button" className="entry-open" title={TEMPLATE_TEXT.use} onClick={() => p.onUse(t.id)}>
                <span className="entry-name">{t.name}</span>
              </button>
              <button
                type="button"
                className="button-small template-more"
                aria-label={TEMPLATE_TEXT.menuOf(t.name)}
                aria-haspopup="menu"
                aria-expanded={menu.openFor === t.id}
                onClick={(e) => menu.open(t.id, e.currentTarget, pointBelowEnd(e.currentTarget), [{ title: null, rows: ROWS }], chosen(t, index, e.currentTarget), t.name)}
              >
                ⋯
              </button>
            </li>
          ))}
        </ul>
      )}
      {menu.node}
      {renaming !== null && createPortal(<RenameTemplateDialog key={renaming.id} template={renaming} registry={p.registry} frame={p.frame} onClose={() => setRenaming(null)} />, document.body)}
    </section>
  );
}
