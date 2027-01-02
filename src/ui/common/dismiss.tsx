import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { flushSync } from "react-dom";
import { askNative, usesNativeAlert } from "../../services/alert";
import { AppError } from "../../services/ipc";
import { CloseGlyph } from "../../design/ui/CloseGlyph";
import { T } from "../../text";
import { detailsOf } from "./errorText";
import { toastError } from "./toastError";

export { CloseGlyph };

export type CloseReason = "x" | "scrim" | "swipe" | "back" | "escape";

export interface DraftGuard {
  title: string;
  message: string;
}

export const KEEP_EDITING = T.common.discard.keep;

export const DISCARD = T.common.discard.discard;

export const ASK_WAIT_MS = 1000;

export type CloseClass = "sheet-close" | "modal-close" | "drawer-close" | "popover-close" | "palette-close" | "inspector-close" | "menu-close";

export const CLOSE_CONTROLS = ".sheet-close, .modal-close, .drawer-close, .popover-close, .palette-close, .inspector-close, .menu-close";

export function CloseButton(p: { className: CloseClass; onPress(): void }) {
  return (
    <button type="button" className={p.className} aria-label={T.common.close} onClick={() => p.onPress()}>
      <CloseGlyph />
    </button>
  );
}

export interface ScrimPress {
  onPointerDown(e: ReactPointerEvent<HTMLElement>): void;
  onPointerUp(e: ReactPointerEvent<HTMLElement>): void;
  onPointerCancel(): void;
  onClick(e: MouseEvent<HTMLElement>): void;
}

export function useScrimPress(onPress: () => void, ignore?: () => boolean): ScrimPress {
  const press = useRef<"none" | "down" | "tapped">("none");
  return {
    onPointerDown: (e) => {
      press.current = e.target === e.currentTarget && ignore?.() !== true ? "down" : "none";
    },
    onPointerUp: (e) => {
      press.current = press.current === "down" && document.elementFromPoint(e.clientX, e.clientY) === e.currentTarget ? "tapped" : "none";
    },
    onPointerCancel: () => {
      press.current = "none";
    },
    onClick: (e) => {
      const tapped = press.current === "tapped";
      press.current = "none";
      if (tapped && e.target === e.currentTarget) onPress();
    },
  };
}

function reportsError(move: () => void): boolean {
  let reported = false;
  const onError = (): void => {
    reported = true;
  };
  window.addEventListener("error", onError);
  try {
    move();
  } finally {
    window.removeEventListener("error", onError);
  }
  return reported;
}

export function commitFocus(root: HTMLElement, what: string): boolean {
  const active = document.activeElement;
  if (active === root || !root.contains(active)) return true;
  const failed = reportsError(() => root.focus());
  if (document.activeElement !== root) throw new Error(`${what} could not take focus from its field to commit it`);
  return !failed;
}

export function letGoOfFocus(): boolean {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return true;
  return !reportsError(() => {
    active.blur();
    const { body } = document;
    if (document.activeElement !== active || active === body) return;
    body.tabIndex = -1;
    body.focus({ preventScroll: true });
    body.removeAttribute("tabindex");
  });
}

export const UNSAVED_TITLE = T.common.discard.ask;

export function pendingGuard(guards: readonly (DraftGuard | null)[]): DraftGuard | null {
  const set = guards.filter((g): g is DraftGuard => g !== null);
  if (set.length === 0) return null;
  const [only] = set;
  if (set.length === 1 && only !== undefined) return only;
  return { title: UNSAVED_TITLE, message: set.map((g) => g.message).join(" ") };
}

export interface HeldGuard {
  owner: symbol;
  guard: DraftGuard | null;
}

export interface GuardSlot {
  current: readonly HeldGuard[];
}

export const GuardContext = createContext<GuardSlot | null>(null);

export function useCloseGuard(guard: DraftGuard | null): void {
  const slot = useContext(GuardContext);
  if (slot === null) throw new Error("useCloseGuard needs a Dialog or Sheet around it");
  const [owner] = useState(() => Symbol("close guard"));
  useLayoutEffect(() => {
    if (slot.current.some((h) => h.owner === owner)) throw new Error("useCloseGuard: one guard joined its Dialog or Sheet twice");
    slot.current = [...slot.current, { owner, guard: null }];
    return () => {
      if (!slot.current.some((h) => h.owner === owner)) throw new Error("useCloseGuard: a guard left a Dialog or Sheet it never joined");
      slot.current = slot.current.filter((h) => h.owner !== owner);
    };
  }, [slot, owner]);
  useLayoutEffect(() => {
    const held = slot.current.find((h) => h.owner === owner);
    if (held === undefined) throw new Error("useCloseGuard set a guard it does not hold");
    held.guard = guard;
  });
}

const UNSAVED: DraftGuard = { title: UNSAVED_TITLE, message: T.common.discard.unsaved };

export function AskIfTyped(p: { when: boolean }): null {
  useCloseGuard(p.when ? UNSAVED : null);
  return null;
}

export type AfterClose = () => void;

export type AskFirst = (drafts: readonly DraftGuard[], then: () => void) => boolean;

const AskFirstContext = createContext<AskFirst | null>(null);

export function useAskFirst(): AskFirst {
  const askFirst = useContext(AskFirstContext);
  return (drafts, then) => {
    if (askFirst === null) throw new Error("useAskFirst needs a Dialog or Sheet around it");
    return askFirst(drafts, then);
  };
}

export interface CloseRequest {
  close(reason: CloseReason, then?: AfterClose): boolean;
  scope(children: ReactNode): ReactNode;
}

interface NativeAsk {
  at: number;
  token: symbol;
}

export function useRequestClose(ref: RefObject<HTMLElement | null>, onClose: () => void, what: string, onKeep?: (guard: DraftGuard) => void): CloseRequest {
  const slot = useRef<readonly HeldGuard[]>([]);
  const native = useRef<NativeAsk | null>(null);
  const inline = useRef(false);
  const mounted = useRef(false);
  const latest = useRef(onClose);
  const kept = useRef(onKeep);
  const back = useRef<Element | null>(null);
  const after = useRef<(() => void) | null>(null);
  const [asking, setAsking] = useState<DraftGuard | null>(null);
  useLayoutEffect(() => {
    latest.current = onClose;
    kept.current = onKeep;
  });
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const request = useCallback(
    (reason: CloseReason, drafts: readonly DraftGuard[], act: () => void): boolean => {
      if (inline.current) return false;
      const waiting = native.current;
      if (waiting !== null) {
        if (performance.now() - waiting.at < ASK_WAIT_MS) return false;
        native.current = null;
        throw new Error(`${what}'s discard ask got no answer from iOS within ${ASK_WAIT_MS} ms`);
      }
      const root = ref.current;
      if (root === null) throw new Error(`${what} closed without its element`);
      const was = document.activeElement;
      if (reason !== "escape" && !flushSync(() => commitFocus(root, what))) return false;
      const guard = pendingGuard([...new Set([...slot.current.map((h) => h.guard), ...drafts])]);
      if (guard === null) {
        act();
        return true;
      }
      if (!usesNativeAlert()) {
        inline.current = true;
        back.current = was;
        after.current = act;
        setAsking(guard);
        return false;
      }
      const token = Symbol("discard ask");
      native.current = { at: performance.now(), token };
      const current = (): boolean => native.current !== null && native.current.token === token;
      void askNative({ title: guard.title, message: guard.message, confirm: { label: DISCARD, destructive: true }, cancel: KEEP_EDITING }).then(
        (answer) => {
          if (!current()) return;
          native.current = null;
          if (!mounted.current) return;
          if (answer !== "confirm") {
            kept.current?.(guard);
            return;
          }
          act();
        },
        (e: unknown) => {
          if (current()) native.current = null;
          if (!(e instanceof AppError)) throw e;
          toastError(e, detailsOf(e));
        },
      );
      return false;
    },
    [ref, what],
  );
  const close = useCallback(
    (reason: CloseReason, then?: AfterClose): boolean =>
      request(reason, [], () => {
        latest.current();
        then?.();
      }),
    [request],
  );
  const askFirst = useCallback<AskFirst>(
    (drafts, then) =>
      request("x", drafts, () => {
        const root = ref.current;
        if (root === null) throw new Error(`${what} went on without its element`);
        if (!root.contains(document.activeElement)) root.focus();
        then();
      }),
    [request, ref, what],
  );
  const keep = (): void => {
    inline.current = false;
    after.current = null;
    flushSync(() => setAsking(null));
    const root = ref.current;
    if (root === null) throw new Error(`${what} kept editing without its element`);
    const was = back.current;
    back.current = null;
    (was instanceof HTMLElement && was.isConnected && root.contains(was) ? was : root).focus();
  };
  const keepEditing = (guard: DraftGuard): void => {
    keep();
    kept.current?.(guard);
  };
  const discard = (): void => {
    inline.current = false;
    back.current = null;
    const act = after.current;
    if (act === null) throw new Error(`${what} discarded without a next step`);
    after.current = null;
    flushSync(() => setAsking(null));
    act();
  };
  const scope = (children: ReactNode): ReactNode => (
    <GuardContext.Provider value={slot}>
      <AskFirstContext.Provider value={askFirst}>{children}</AskFirstContext.Provider>
      {asking !== null && <DiscardAsk guard={asking} onDismiss={keep} onKeep={() => keepEditing(asking)} onDiscard={discard} />}
    </GuardContext.Provider>
  );
  return { close, scope };
}

function DiscardAsk(p: { guard: DraftGuard; onDismiss(): void; onKeep(): void; onDiscard(): void }) {
  const scrimRef = useRef<HTMLDivElement>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const keepRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const messageId = useId();
  useOverlayEntry(scrimRef, () => {
    p.onDismiss();
    return true;
  });
  useEffect(() => {
    const keep = keepRef.current;
    if (keep === null) throw new Error("The discard ask rendered without Keep editing");
    keep.focus();
    const onFocusIn = (e: FocusEvent): void => {
      const box = boxRef.current;
      if (box === null) throw new Error("The discard ask lost its box");
      if (e.target instanceof Node && box.contains(e.target)) return;
      keep.focus();
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, []);
  const onKeyDown = (e: KeyboardEvent<HTMLElement>): void => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      p.onDismiss();
      return;
    }
    if (e.key !== "Tab") return;
    e.preventDefault();
    e.stopPropagation();
    const box = boxRef.current;
    if (box === null) throw new Error("The discard ask lost its box");
    const buttons = [...box.querySelectorAll("button")];
    const at = buttons.findIndex((b) => b === document.activeElement);
    buttons[(at + (e.shiftKey ? buttons.length - 1 : 1)) % buttons.length].focus();
  };
  return (
    <div
      ref={scrimRef}
      className="discard-scrim"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) e.preventDefault();
      }}
    >
      <div ref={boxRef} className="discard-ask" role="alertdialog" aria-modal="true" aria-labelledby={titleId} aria-describedby={messageId} onKeyDown={onKeyDown}>
        <div className="modal-head">
          <CloseButton className="modal-close" onPress={() => p.onKeep()} />
          <h4 id={titleId}>{p.guard.title}</h4>
        </div>
        <p id={messageId}>{p.guard.message}</p>
        <div className="modal-actions">
          <button ref={keepRef} type="button" onClick={() => p.onKeep()}>
            {KEEP_EDITING}
          </button>
          <button type="button" className="button-danger" onClick={() => p.onDiscard()}>
            {DISCARD}
          </button>
        </div>
      </div>
    </div>
  );
}

interface OverlayEntry {
  element: RefObject<HTMLElement | null>;
  backOnly: boolean;
  requestClose(reason: CloseReason, then?: AfterClose): boolean;
}

const overlays: OverlayEntry[] = [];

function useEntry(element: RefObject<HTMLElement | null>, open: boolean, backOnly: boolean, requestClose: OverlayEntry["requestClose"]): void {
  const latest = useRef(requestClose);
  useLayoutEffect(() => {
    latest.current = requestClose;
  });
  useEffect(() => {
    if (!open) return;
    const entry: OverlayEntry = { element, backOnly, requestClose: (reason, then) => latest.current(reason, then) };
    overlays.push(entry);
    return () => {
      const at = overlays.indexOf(entry);
      if (at < 0) throw new Error("an overlay left the stack twice");
      overlays.splice(at, 1);
    };
  }, [element, open, backOnly]);
}

export function useOverlayEntry(element: RefObject<HTMLElement | null>, requestClose: (reason: CloseReason, then?: AfterClose) => boolean): void {
  useEntry(element, true, false, requestClose);
}

export function useBackLayer(element: RefObject<HTMLElement | null>, open: boolean, close: () => void): void {
  useEntry(element, open, true, () => {
    close();
    return true;
  });
}

const PAGE: RefObject<HTMLElement | null> = {
  get current() {
    return document.body;
  },
};

export function useShellLayer(open: boolean, close: () => void): void {
  useBackLayer(PAGE, open, close);
}

export function useBackFromEdit(field: RefObject<HTMLElement | null>, cancel: () => void): void {
  useBackLayer(field, true, () => {
    if (document.activeElement === field.current) letGoOfFocus();
    else cancel();
  });
}

const modals = (): OverlayEntry[] => overlays.filter((o) => !o.backOnly);

export function requestCloseOf(el: HTMLElement, reason: CloseReason, then?: AfterClose): boolean {
  const entry = modals().find((o) => o.element.current === el);
  if (entry === undefined) throw new Error("requestCloseOf: the element is no open overlay");
  return entry.requestClose(reason, then);
}

function closeTopOf(entries: readonly OverlayEntry[], reason: CloseReason): boolean {
  const placed = entries.map((entry) => {
    const el = entry.element.current;
    if (el === null) throw new Error("an open overlay has no element to order it by");
    return { entry, el };
  });
  const innermost = placed.filter((a) => !placed.some((b) => b.el !== a.el && a.el.contains(b.el)));
  const top = innermost[innermost.length - 1];
  if (top === undefined) return false;
  top.entry.requestClose(reason);
  return true;
}

export function closeTopOverlay(): boolean {
  return closeTopOf(modals(), "escape");
}

export function closeTopLayer(): boolean {
  return closeTopOf(overlays, "back");
}
