import { useSyncExternalStore } from "react";
import { haptic } from "../../services/haptics";
import { CloseGlyph } from "./CloseGlyph";

export type Tone = "ok" | "bad";

export interface ToastAction {
  label: string;
  run(): void;
}

interface Offer {
  action: ToastAction | null;
  gone(): void;
}

interface Entry {
  id: number;
  text: string;
  tone: Tone | null;
  details: string | null;
  offer: Offer | null;
}

export const TOAST_MS = 4000;
export const TOAST_ACTION_MS = 6000;
export const CLOSE_TOAST = "Close";
export const DISMISS = "Dismiss";
export const COPY_DETAILS = "Copy details";
export const DETAILS_COPIED = "Details copied";

const listeners = new Set<() => void>();
let entries: readonly Entry[] = [];
let next = 0;

const publish = (list: readonly Entry[]): void => {
  entries = list;
  [...listeners].forEach((cb) => cb());
};

const drop = (id: number): void => {
  const gone = entries.filter((e) => e.id === id);
  publish(entries.filter((e) => e.id !== id));
  gone.forEach((e) => e.offer?.gone());
};

export function toastWithoutHaptic(text: string, tone?: Tone, details?: string): void {
  const id = next;
  next += 1;
  publish([...entries, { id, text, tone: tone ?? null, details: details ?? null, offer: null }]);
  if (tone !== "bad") setTimeout(() => drop(id), TOAST_MS);
}

export function toast(text: string, tone?: Tone, details?: string): void {
  toastWithoutHaptic(text, tone, details);
  if (tone === "bad") haptic("error");
}

const withdraw = (id: number): void => {
  const offers = entries.flatMap((e) => (e.id === id && e.offer !== null && e.offer.action !== null ? [e.offer] : []));
  if (offers.length === 0) return;
  publish(entries.map((e) => (e.id === id && e.offer !== null ? { ...e, offer: { ...e.offer, action: null } } : e)));
};

export function toastWithAction(text: string, action: ToastAction, gone: () => void): () => void {
  const id = next;
  next += 1;
  publish([...entries, { id, text, tone: null, details: null, offer: { action, gone } }]);
  setTimeout(() => drop(id), TOAST_ACTION_MS);
  return () => withdraw(id);
}

export function withdrawToastActions(): void {
  entries.map((e) => e.id).forEach(withdraw);
}

export function clearToasts(): void {
  const all = entries;
  publish([]);
  all.forEach((e) => e.offer?.gone());
}

const subscribe = (cb: () => void): (() => void) => {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
};

const snapshot = (): readonly Entry[] => entries;

const copyFailed = (e: unknown): void => {
  console.error(e);
  toast(`Could not copy the details: ${e instanceof Error ? e.message : String(e)}. Select the text and copy it by hand.`, "bad");
};

const copy = (details: string): void => {
  try {
    navigator.clipboard.writeText(details).then(() => toast(DETAILS_COPIED, "ok"), copyFailed);
  } catch (e) {
    copyFailed(e);
  }
};

function Held(p: { entry: Entry }) {
  const details = p.entry.details;
  return (
    <div className="toast-bad">
      <div role="alert" className="toast bad">
        {p.entry.text}
      </div>
      <div className="toast-actions">
        {details !== null && (
          <button type="button" className="button-small" onClick={() => copy(details)}>
            {COPY_DETAILS}
          </button>
        )}
        <button type="button" className="button-small" onClick={() => drop(p.entry.id)}>
          {DISMISS}
        </button>
      </div>
    </div>
  );
}

function Offered(p: { entry: Entry; action: ToastAction | null }) {
  const { entry, action } = p;
  return (
    <div className="toast-offer">
      <div role="status" className="toast">
        {entry.text}
      </div>
      <div className="toast-actions">
        {action !== null && (
          <button
            type="button"
            className="button-small"
            onClick={() => {
              drop(entry.id);
              action.run();
            }}
          >
            {action.label}
          </button>
        )}
        <button type="button" className="toast-x" aria-label={CLOSE_TOAST} title={CLOSE_TOAST} onClick={() => drop(entry.id)}>
          <CloseGlyph />
        </button>
      </div>
    </div>
  );
}

export function Toasts() {
  const list = useSyncExternalStore(subscribe, snapshot);
  return (
    <div className="toasts">
      {list.map((e) =>
        e.tone === "bad" ? (
          <Held key={e.id} entry={e} />
        ) : e.offer !== null ? (
          <Offered key={e.id} entry={e} action={e.offer.action} />
        ) : (
          <div key={e.id} role="status" className={e.tone === null ? "toast" : `toast ${e.tone}`}>
            {e.text}
          </div>
        ),
      )}
    </div>
  );
}
