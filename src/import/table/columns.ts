export type Field = "name" | "group" | "start" | "end" | "days" | "who" | "step" | "status" | "progress" | "links" | "kind" | "note";
export type Picks = Partial<Record<Field, number>>;

export const CSV_HEADINGS: Readonly<Record<Field, readonly string[]>> = {
  name: ["Name"],
  group: ["Group", "Gruppe"],
  start: ["Start"],
  end: ["End", "Ende"],
  days: ["Days", "Tage"],
  who: ["Assignees", "Zuständig"],
  step: ["Step", "Schritt"],
  status: ["Status"],
  progress: ["Progress", "Fortschritt"],
  links: ["Depends on", "Wartet auf"],
  kind: ["Kind", "Art"],
  note: ["Note", "Notiz"],
};

const NUMBERED = /(?:^|[^a-zäöüß])(?:id|no|nr)(?:$|[^a-zäöüß])|number|nummer|mode|modus/;

const PATTERNS: readonly (readonly [Field, (heading: string) => boolean])[] = [
  ["name", (h) => /^(task|name|title|titel|aufgabe|vorgang|bezeichnung)/.test(h) && !NUMBERED.test(h)],
  ["group", (h) => /group|phase|area|gruppe|bereich/.test(h)],
  ["start", (h) => /start|begin|anfang/.test(h)],
  ["end", (h) => /^(end|due|finish|deadline|fällig|fertig ?stell)/.test(h)],
  ["days", (h) => /day|duration|dauer|^(arbeits)?tage/.test(h)],
  ["who", (h) => /person|assign|owner|who|resource|ressource|zuständig|verantwortlich|bearbeiter/.test(h)],
  ["step", (h) => /step|status|state|schritt/.test(h)],
  ["progress", (h) => /progress|%|percent|fortschritt|prozent/.test(h)],
  ["links", (h) => /^depend|predecessor|vorgänger|abhängig/.test(h)],
  ["kind", (h) => /^(kind|type|art|typ)$/.test(h)],
  ["note", (h) => /^(note|notiz|comment|bemerkung|beschreibung|description)/.test(h)],
];

const plain = (heading: string): string => heading.normalize("NFC").toLowerCase();

const isOwn = (field: Field) => (heading: string): boolean => CSV_HEADINGS[field].some((h) => plain(h) === heading);

export function guessColumns(head: readonly string[]): Picks {
  const headings = head.map(plain);
  const pick = (picks: Picks, field: Field, fits: (heading: string) => boolean): Picks => {
    if (picks[field] !== undefined) return picks;
    const taken = Object.values(picks);
    const at = headings.findIndex((h, i) => fits(h) && !taken.includes(i));
    return at < 0 ? picks : { ...picks, [field]: at };
  };
  const own = PATTERNS.reduce<Picks>((picks, [field]) => pick(picks, field, isOwn(field)), {});
  const guessed = PATTERNS.reduce((picks, [field, fits]) => pick(picks, field, fits), own);
  return guessed.step === undefined ? guessed : pick(guessed, "status", isOwn("status"));
}
