import { STEP_COLOURS } from "../../domain/model";
import type { ActionId, DeviceId } from "../../log/types";
import type { PlacedEntry } from "../../store/session";
import type { AuthorBook, AuthorName } from "../../sync/authors";

export type Author = { k: "you" } | { k: "member"; member: AuthorName } | { k: "coming" } | { k: "unknown" };

export interface Known {
  book: AuthorBook;
  own: string;
  guest: boolean;
  live: boolean;
  device: DeviceId;
  asked: ReadonlySet<ActionId> | null;
  fresh: ReadonlySet<ActionId>;
  unsent(id: ActionId): boolean;
}

export function authorOf(e: PlacedEntry, k: Known): Author {
  const member = k.book.memberAt(e.place);
  if (member !== null) return member.id === k.own ? { k: "you" } : { k: "member", member };
  if (e.dev === k.device && (k.guest || k.fresh.has(e.id) || k.unsent(e.id))) return { k: "you" };
  if (k.live && (k.asked === null || !k.asked.has(e.id))) return { k: "coming" };
  return { k: "unknown" };
}

export function authorChoices(entries: readonly { author: Author }[], book: AuthorBook): readonly AuthorName[] {
  const ids = new Set(entries.flatMap(({ author }) => (author.k === "member" ? [author.member.id] : [])));
  const found = book.members.filter((m) => ids.has(m.id));
  return [...found.filter((m) => !m.removed), ...found.filter((m) => m.removed)];
}

export function personColour(book: AuthorBook, id: string | null): string {
  const at = book.members.filter((m) => !m.removed).findIndex((m) => m.id === id);
  return at === -1 ? "var(--dim)" : `var(--s-${STEP_COLOURS[at % STEP_COLOURS.length]})`;
}
