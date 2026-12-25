import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import type { ActionId } from "../../log/types";
import type { PlanShare } from "../../store/registry";
import { usePlanView, type PlacedEntry, type PlanSession } from "../../store/session";
import type { AuthorBook } from "../../sync/authors";
import { shareOffered } from "../../sync/offered";
import { useLiveShares, useSyncRegistry } from "../../sync/SyncProvider";
import { SHARE_TEXT } from "../share/text";
import { authorOf, type Author } from "./historyAuthor";
import { NameReader, OLD_SERVER, type Names } from "./nameReader";
import { errorWhole } from "../../services/errorSaid";

export interface NamedShare {
  share: PlanShare;
  own: string;
}

export interface AuthoredEntry {
  entry: PlacedEntry;
  author: Author;
}

export interface NamesNote {
  text: string;
  failed: boolean;
}

export interface HistoryAuthors {
  named: { book: AuthorBook; entries: readonly AuthoredEntry[] } | null;
  notes: readonly NamesNote[];
}

type Reach = "live" | "offline" | "over";

const said = (text: string): NamesNote => ({ text, failed: false });
const failure = (error: string): NamesNote => ({ text: SHARE_TEXT.namesFailed(error), failed: true });

function notesOf({ book, heldError, error }: Names, reach: Reach): readonly NamesNote[] {
  const held = heldError === null ? [] : [failure(errorWhole(heldError))];
  if (reach === "live") {
    if (error === null) return [];
    return [error.code === OLD_SERVER ? said(SHARE_TEXT.namesOldServer) : failure(errorWhole(error)), ...held];
  }
  if (book !== null) return [said(reach === "offline" ? SHARE_TEXT.namesOffline : SHARE_TEXT.namesOver), ...held];
  return held.length > 0 || reach === "over" ? held : [said(SHARE_TEXT.namesOfflineNone)];
}

export function useNamedShare(session: PlanSession): NamedShare | null {
  const registry = useSyncRegistry();
  const shares = useLiveShares();
  if (!shareOffered()) return null;
  const plan = session.view().plan.id;
  const share = registry.plans().find((p) => p.id === plan)?.share;
  if (share === undefined || share.state === "unknown" || share.stage === "filling") return null;
  const own = shares.memberId(share.id);
  return own === null ? null : { share, own };
}

export function useHistoryAuthors(session: PlanSession, { share, own }: NamedShare): HistoryAuthors {
  const view = usePlanView(session);
  const shares = useLiveShares();
  const device = useSyncRegistry().device.deviceId;
  const version = shares.version();
  const link = shares.state(share.id).kind;
  const live = share.state === "live";
  const reach: Reach = !live ? "over" : link === "offline" ? "offline" : "live";
  const entries = useMemo(() => session.placedHistory(), [session, view]);
  const [opened] = useState<ReadonlySet<ActionId>>(() => new Set(entries.map((e) => e.id)));
  const reader = useMemo(
    () =>
      new NameReader({
        held: () => shares.authorsHeld(share.id),
        read: () => shares.authors(share.id),
        present: () => new Set(session.history().flatMap((e) => (shares.unsent(share.id, e.id) ? [] : [e.id]))),
        now: Date.now,
      }),
    [shares, session, share.id],
  );
  useEffect(() => {
    reader.start();
    return () => reader.stop();
  }, [reader]);
  useEffect(() => reader.allow(reach === "live"), [reader, reach]);
  const lastLink = useRef(link);
  useEffect(() => {
    const before = lastLink.current;
    lastLink.current = link;
    if (link === "synced" && before !== "synced" && before !== "offline") reader.wake();
  }, [reader, link]);
  const seen = useRef(opened);
  useEffect(() => {
    const grown = entries.some((e) => !seen.current.has(e.id));
    seen.current = new Set(entries.map((e) => e.id));
    if (grown) reader.changed();
  }, [reader, entries]);
  const names = useSyncExternalStore(
    useCallback((cb: () => void) => reader.subscribe(cb), [reader]),
    () => reader.names(),
  );
  const named = useMemo(() => {
    const { book, asked } = names;
    if (book === null) return null;
    const known = {
      book,
      own,
      guest: share.kind === "guest",
      live,
      device,
      asked,
      fresh: new Set(entries.flatMap((e) => (opened.has(e.id) ? [] : [e.id]))),
      unsent: (id: ActionId): boolean => shares.unsent(share.id, id),
    };
    return { book, entries: entries.map((entry) => ({ entry, author: authorOf(entry, known) })) };
  }, [names, entries, own, share.kind, share.id, live, device, opened, shares, version]);
  return { named, notes: notesOf(names, reach) };
}
