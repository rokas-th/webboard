import { useEffect, useLayoutEffect, useRef, type FocusEvent, type KeyboardEvent } from "react";
import type { PlanId } from "../../domain/model";
import { usesNativeMenu, type NativeMenuSection } from "../../services/nativeMenu";
import type { Registry } from "../../store/registry";
import type { PlanSession } from "../../store/session";
import { useBackLayer } from "../common/dismiss";
import { MENU_LIST, moved, useNativeMenu } from "../common/menu";
import { openingFocus } from "../common/openingFocus";
import { SHARE_TEXT } from "../share/text";
import { COPY_TEXT, TEMPLATE_TEXT } from "./copyText";
import { exportFlow, importFlow, updateFlow } from "./fileFlows";
import { openTable } from "./tableDraft";
import { TABLE_TEXT } from "./tableText";
import { T } from "../../text";

const mounted = (b: HTMLButtonElement | null, missing: string): HTMLButtonElement => {
  if (b === null) throw new Error(missing);
  return b;
};

type Props = {
  session: PlanSession;
  registry: Registry;
  open: boolean;
  onOpenChange(open: boolean): void;
  onOpen(id: PlanId): void;
  onDuplicate: (() => void) | null;
  onSaveTemplate: (() => void) | null;
  onPrint?: () => void;
  onShare?: () => void;
};

const planRows = (p: Props): readonly NativeMenuSection[] => [
  {
    title: null,
    rows: [
      ...(p.onDuplicate === null ? [] : [{ id: "duplicate", title: COPY_TEXT.menu, checked: false }]),
      ...(p.onSaveTemplate === null ? [] : [{ id: "template", title: TEMPLATE_TEXT.saveMenu, checked: false }]),
      { id: "export", title: T.plans.file.export, checked: false },
      { id: "import", title: T.plans.file.import, checked: false },
      { id: "table", title: TABLE_TEXT.menu, checked: false },
      { id: "update", title: T.shell.menu.update, checked: false },
    ],
  },
];

function runRow(p: Props, id: string): void {
  if (id === "duplicate" && p.onDuplicate !== null) p.onDuplicate();
  else if (id === "template" && p.onSaveTemplate !== null) p.onSaveTemplate();
  else if (id === "export") void exportFlow(p.session);
  else if (id === "import") void importFlow(p.registry, p.onOpen);
  else if (id === "table") openTable(p.session);
  else if (id === "update") void updateFlow(p.session, p.registry);
  else throw new Error(`PlanMenu: the native menu chose ${JSON.stringify(id)}, which is no row of the Plan menu`);
}

function NativePlanMenu(p: Props) {
  const menu = useNativeMenu("PlanMenu");
  const toggle = useRef<HTMLButtonElement>(null);
  const latest = useRef(p);
  useLayoutEffect(() => {
    latest.current = p;
  });
  const { open, onOpenChange } = p;
  const { open: shown, dismiss } = menu;
  const wasShown = useRef(false);
  useEffect(() => {
    if (wasShown.current && !shown) onOpenChange(false);
    wasShown.current = shown;
  }, [shown, onOpenChange]);
  useEffect(() => {
    if (!open && shown) dismiss();
  }, [open, shown, dismiss]);
  return (
    <div className="plan-menu">
      <button
        type="button"
        ref={toggle}
        className="button-small"
        aria-label={T.shell.menu.label}
        aria-haspopup="menu"
        aria-expanded={shown}
        onClick={() => {
          onOpenChange(true);
          try {
            menu.show(toggle.current, planRows(p), (id) => runRow(latest.current, id));
          } catch (e) {
            onOpenChange(false);
            throw e;
          }
        }}
      >
        ⋯
      </button>
    </div>
  );
}

function HtmlPlanMenu(p: Props) {
  const { open, onOpenChange } = p;
  const toggle = useRef<HTMLButtonElement>(null);
  const duplicateItem = useRef<HTMLButtonElement>(null);
  const templateItem = useRef<HTMLButtonElement>(null);
  const exportItem = useRef<HTMLButtonElement>(null);
  const importItem = useRef<HTMLButtonElement>(null);
  const tableItem = useRef<HTMLButtonElement>(null);
  const updateItem = useRef<HTMLButtonElement>(null);
  const shareItem = useRef<HTMLButtonElement>(null);
  const printItem = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);

  const items = (): HTMLButtonElement[] => [
    ...(p.onDuplicate === null ? [] : [mounted(duplicateItem.current, "PlanMenu opened without its Duplicate item")]),
    ...(p.onSaveTemplate === null ? [] : [mounted(templateItem.current, "PlanMenu opened without its Save as template item")]),
    mounted(exportItem.current, "PlanMenu opened without its Export item"),
    mounted(importItem.current, "PlanMenu opened without its Import item"),
    mounted(tableItem.current, "PlanMenu opened without its Import CSV item"),
    mounted(updateItem.current, "PlanMenu opened without its Update item"),
    ...(p.onShare === undefined ? [] : [mounted(shareItem.current, "PlanMenu opened without its Share item")]),
    ...(p.onPrint === undefined ? [] : [mounted(printItem.current, "PlanMenu opened without its Print item")]),
  ];

  useEffect(() => {
    if (!open) return;
    if (list.current === null) throw new Error("PlanMenu opened without its list");
    openingFocus(list.current, items()[0]).focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent): void => {
      if (e.target instanceof Node && box.current !== null && box.current.contains(e.target)) return;
      onOpenChange(false);
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open, onOpenChange]);

  const close = (): void => {
    onOpenChange(false);
    mounted(toggle.current, "PlanMenu without its toggle").focus();
  };
  useBackLayer(box, open, close);

  const onKey = (e: KeyboardEvent): void => {
    if (!open) return;
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    const rows = items();
    const to = moved(e.key, rows.findIndex((b) => b === document.activeElement), rows.length);
    if (to === null) return;
    e.preventDefault();
    rows[to].focus();
  };

  const onLeave = (e: FocusEvent<HTMLDivElement>): void => {
    if (!open) return;
    if (e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)) return;
    onOpenChange(false);
  };

  const exportPlan = (): void => {
    onOpenChange(false);
    void exportFlow(p.session);
  };

  const importPlan = (): void => {
    onOpenChange(false);
    void importFlow(p.registry, p.onOpen);
  };

  const updatePlan = (): void => {
    onOpenChange(false);
    void updateFlow(p.session, p.registry);
  };

  const closing = (run: (() => void) | undefined): (() => void) | null =>
    run === undefined
      ? null
      : () => {
          onOpenChange(false);
          run();
        };
  const asking = (ask: (() => void) | null): (() => void) | null =>
    ask === null
      ? null
      : () => {
          close();
          ask();
        };
  const duplicatePlan = asking(p.onDuplicate);
  const saveTemplate = asking(p.onSaveTemplate);
  const importTable = asking(() => openTable(p.session));
  const printPlan = closing(p.onPrint);
  const sharePlan = closing(p.onShare);

  return (
    <div className="plan-menu" ref={box} onKeyDown={onKey} onBlur={onLeave} onMouseDown={(e) => e.preventDefault()}>
      <button
        type="button"
        ref={toggle}
        className="button-small"
        aria-label={T.shell.menu.label}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => (open ? close() : onOpenChange(true))}
      >
        ⋯
      </button>
      {open && (
        <div ref={list} className={MENU_LIST} role="menu" aria-label={T.phone.plan}>
          {duplicatePlan === null ? (
            <button type="button" role="menuitem" className="choice-row" disabled>
              {COPY_TEXT.emptyPlan}
            </button>
          ) : (
            <button type="button" role="menuitem" ref={duplicateItem} className="choice-row" onClick={duplicatePlan}>
              {COPY_TEXT.menu}
            </button>
          )}
          {saveTemplate !== null && (
            <button type="button" role="menuitem" ref={templateItem} className="choice-row" onClick={saveTemplate}>
              {TEMPLATE_TEXT.saveMenu}
            </button>
          )}
          <button type="button" role="menuitem" ref={exportItem} className="choice-row" onClick={exportPlan}>
            {T.plans.file.export}
          </button>
          <button type="button" role="menuitem" ref={importItem} className="choice-row" onClick={importPlan}>
            {T.plans.file.import}
          </button>
          {importTable !== null && (
            <button type="button" role="menuitem" ref={tableItem} className="choice-row" onClick={importTable}>
              {TABLE_TEXT.menu}
            </button>
          )}
          <button type="button" role="menuitem" ref={updateItem} className="choice-row" onClick={updatePlan}>
            {T.shell.menu.update}
          </button>
          {sharePlan !== null && (
            <button type="button" role="menuitem" ref={shareItem} className="choice-row" onClick={sharePlan}>
              {SHARE_TEXT.share}
            </button>
          )}
          {printPlan !== null && (
            <button type="button" role="menuitem" ref={printItem} className="choice-row" onClick={printPlan}>
              {T.palette.print}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function PlanMenu(p: Props) {
  return usesNativeMenu() ? <NativePlanMenu {...p} /> : <HtmlPlanMenu {...p} />;
}
