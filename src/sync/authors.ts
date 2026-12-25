import { AppError } from "../services/appError";
import type { Place } from "../store/doc";

export interface AuthorName {
  id: string;
  name: string;
  removed: boolean;
}

export type AuthorSpan = readonly [client: number, clock: number, length: number];

export interface AuthorSpans {
  member: string;
  spans: readonly AuthorSpan[];
}

export interface ShareAuthors {
  members: readonly AuthorName[];
  authors: readonly AuthorSpans[];
}

interface Range {
  from: number;
  to: number;
}

const isCount = (x: unknown): x is number => typeof x === "number" && Number.isSafeInteger(x) && x >= 0;

const isSpan = (raw: unknown): raw is AuthorSpan => {
  if (!Array.isArray(raw) || raw.length !== 3) return false;
  const [client, clock, length] = raw;
  return isCount(client) && isCount(clock) && isCount(length) && length > 0 && Number.isSafeInteger(clock + length);
};

const isName = (raw: unknown): raw is AuthorName =>
  typeof raw === "object" &&
  raw !== null &&
  "id" in raw &&
  typeof raw.id === "string" &&
  "name" in raw &&
  typeof raw.name === "string" &&
  "removed" in raw &&
  typeof raw.removed === "boolean";

const isAuthor = (raw: unknown): raw is AuthorSpans =>
  typeof raw === "object" && raw !== null && "member" in raw && typeof raw.member === "string" && "spans" in raw && Array.isArray(raw.spans) && raw.spans.every(isSpan);

export function parseAuthors(raw: unknown, cmd: string): ShareAuthors {
  const bad = (): AppError => new AppError("ipc.shape", `${cmd} answered an unexpected shape`);
  if (typeof raw !== "object" || raw === null || !("members" in raw) || !("authors" in raw)) throw bad();
  const { members, authors } = raw;
  if (!Array.isArray(members) || !members.every(isName) || !Array.isArray(authors) || !authors.every(isAuthor)) throw bad();
  const ids = new Set(members.map((m) => m.id));
  if (ids.size !== members.length || authors.some((a) => !ids.has(a.member))) throw bad();
  return {
    members: members.map(({ id, name, removed }) => ({ id, name, removed })),
    authors: authors.map(({ member, spans }) => ({ member, spans })),
  };
}

const joined = (ranges: readonly Range[]): readonly Range[] =>
  [...ranges]
    .sort((a, b) => a.from - b.from)
    .reduce<Range[]>((out, r) => {
      const last = out[out.length - 1];
      if (last !== undefined && r.from <= last.to) last.to = Math.max(last.to, r.to);
      else out.push({ ...r });
      return out;
    }, []);

const holds = (ranges: readonly Range[], clock: number): boolean => {
  let low = 0;
  let high = ranges.length;
  while (low < high) {
    const mid = (low + high) >>> 1;
    if (ranges[mid].to <= clock) low = mid + 1;
    else high = mid;
  }
  return low < ranges.length && ranges[low].from <= clock;
};

export class AuthorBook {
  readonly members: readonly AuthorName[];
  private readonly clients: ReadonlyMap<number, readonly { member: AuthorName; ranges: readonly Range[] }[]>;

  constructor(raw: ShareAuthors) {
    this.members = raw.members;
    const people = new Map(raw.members.map((m) => [m.id, m]));
    const found = new Map<number, Map<AuthorName, Range[]>>();
    raw.authors.forEach(({ member: id, spans }) => {
      const member = people.get(id);
      if (member === undefined) throw new Error(`AuthorBook: ${id} has changes but is not in the list of people`);
      spans.forEach(([client, clock, length]) => {
        const writers = found.get(client) ?? new Map<AuthorName, Range[]>();
        const ranges = writers.get(member) ?? [];
        ranges.push({ from: clock, to: clock + length });
        found.set(client, writers.set(member, ranges));
      });
    });
    this.clients = new Map([...found].map(([client, writers]) => [client, [...writers].map(([member, ranges]) => ({ member, ranges: joined(ranges) }))]));
  }

  memberAt(place: Place): AuthorName | null {
    const writers = (this.clients.get(place.client) ?? []).filter((w) => holds(w.ranges, place.clock));
    return writers.length === 1 ? writers[0].member : null;
  }
}
