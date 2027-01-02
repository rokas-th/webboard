import { useCallback, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { usesNativeMenu } from "../../services/nativeMenu";
import { ContextMenu, nativeSections, type PickSection, type Point } from "./ContextMenu";
import { useNativeMenu } from "./menu";

export type OpenMenu = (key: string, anchor: HTMLElement, at: Point, sections: readonly PickSection[], onChosen: (id: string) => void, heading?: string, label?: string) => void;

export interface PickMenu {
  open: OpenMenu;
  openOver: OpenMenu;
  openFor: string | null;
  node: ReactNode;
  close(): void;
}

interface Shown {
  key: string;
  anchor: HTMLElement;
  at: Point;
  over: boolean;
  sections: readonly PickSection[];
  heading: string | undefined;
  label: string | undefined;
  onChosen(id: string): void;
}

export const pointBelow = (el: HTMLElement): Point => {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.bottom + 4 };
};

export const pointBelowEnd = (el: HTMLElement): Point => {
  const r = el.getBoundingClientRect();
  return { x: r.right, y: r.bottom + 4, edge: "end" };
};

export const pointAbove = (el: HTMLElement, over: HTMLElement = el): Point => ({ x: el.getBoundingClientRect().left, y: over.getBoundingClientRect().top - 4, above: true });

export function usePickMenu(name: string): PickMenu {
  const native = useNativeMenu(name);
  const { show, dismiss } = native;
  const [shown, setShown] = useState<Shown | null>(null);
  const [nativeKey, setNativeKey] = useState<string | null>(null);
  const current = useRef<Shown | null>(shown);
  useLayoutEffect(() => {
    current.current = shown;
  });
  const openAs = useCallback(
    (over: boolean, ...[key, anchor, at, sections, onChosen, heading, label]: Parameters<OpenMenu>): void => {
      if (usesNativeMenu()) {
        setNativeKey(key);
        show(anchor, nativeSections(sections), onChosen);
        return;
      }
      const was = current.current;
      if (!over && was !== null && was.key === key && was.anchor === anchor) {
        current.current = null;
        setShown(null);
        return;
      }
      const next = { key, anchor, at, over, sections, heading, label, onChosen };
      current.current = next;
      setShown(next);
    },
    [show],
  );
  const open = useCallback<OpenMenu>((...args) => openAs(false, ...args), [openAs]);
  const openOver = useCallback<OpenMenu>((...args) => openAs(true, ...args), [openAs]);
  const close = useCallback(() => {
    current.current = null;
    setShown(null);
  }, []);
  const closeAny = useCallback(() => {
    close();
    dismiss();
  }, [close, dismiss]);
  const node =
    shown === null ? null : <ContextMenu label={shown.label ?? name} heading={shown.heading} at={shown.at} anchor={shown.anchor} over={shown.over} sections={shown.sections} onChosen={shown.onChosen} onClose={close} />;
  const openFor = usesNativeMenu() ? (native.open ? nativeKey : null) : shown === null ? null : shown.key;
  return { open, openOver, openFor, node, close: closeAny };
}
