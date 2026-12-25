import type { SideState } from "../../plan/choices";
import { sideStart, type SideSay } from "../../plan/side";
import type { ChoicesText, GroupSay, StepSay, UnitSay, WhoSay } from "../en/choices";
import { list } from "../plural";
import { label, object, status, stopReason } from "./label";
import { devices, starts } from "./side";
import { amount, colours, conflicts, count, items, link, quoted as q, signed, workingDays } from "./words";

const gone = "entfernt";

const unscheduled = "ohne Termine";

function subject(u: UnitSay): string {
  switch (u.k) {
    case "item":
      return q(u.name);
    case "link":
      return `Verknüpfung ${link(u.from, u.to)}`;
    case "calendar":
      return "Arbeitskalender";
    case "planName":
      return "Name des Plans";
    case "change":
      return "Änderung";
    case "defaults":
      return "Standardwerte des Plans";
    case "baseline":
      return u.name === null ? "Entfernter Basisplan" : `Basisplan ${q(u.name)}`;
    case "step":
      return u.name === null ? "Entfernter Schritt" : `Schritt ${q(u.name)}`;
    case "person":
      return u.name === null ? "Entfernte Person" : `Person ${q(u.name)}`;
  }
}

function pickOf(u: UnitSay): string {
  switch (u.k) {
    case "link":
      return `die Verknüpfung ${link(u.from, u.to)}`;
    case "baseline":
      return u.name === null ? "einen entfernten Basisplan" : object({ k: "baseline", name: u.name });
    case "step":
    case "person":
      return object({ ...u, removed: u.name === null });
    default:
      return object(u);
  }
}

function sideName(s: SideSay): string {
  switch (s.k) {
    case "devices":
      return devices(s.of);
    case "action":
      return label.recorded(s.lbl);
    case "start":
      return starts(s.item, sideStart(s.start), s.moves);
  }
}

function side(s: SideState): string {
  switch (s.k) {
    case "side":
      return sideName(s.side);
    case "stays":
      return `${q(s.item)} bleibt im Papierkorb`;
    case "movedOut":
      return `${q(s.item)} wird aus der Gruppe herausgenommen`;
    case "restored":
      return s.side.k === "devices" ? `${q(s.item)} wird mit der Änderung von ${sideName(s.side)} wiederhergestellt` : `${q(s.item)} wird wiederhergestellt: ${sideName(s.side)}`;
  }
}

function defaultWho(w: WhoSay): string {
  switch (w.k) {
    case "nobody":
      return "niemandem zugewiesen";
    case "removed":
      return "einer entfernten Person zugewiesen";
    case "person":
      return `${q(w.name)} zugewiesen`;
  }
}

function defaultGroup(g: GroupSay): string {
  switch (g.k) {
    case "root":
      return "auf der obersten Ebene";
    case "in":
      return `in ${q(g.name)}`;
    case "missing":
      return "in einer fehlenden Gruppe";
    case "trashed":
      return `in ${q(g.name)} (im Papierkorb)`;
    case "notGroup":
      return `in ${q(g.name)}, das keine Gruppe ist`;
  }
}

function defaultStep(s: StepSay): string {
  switch (s.k) {
    case "firstOpen":
      return "erster offener Schritt";
    case "removed":
      return "entfernter Schritt";
    case "open":
      return `Schritt ${q(s.name)}`;
    case "completing":
      return `Schritt ${q(s.name)}, der Einträge abschliesst`;
  }
}

export const choices: ChoicesText = {
  title: "Wählen, was bleibt",
  choose: "Wählen",
  chooseMore: "Wählen…",
  calendarBanner: "Der Arbeitskalender wurde auf zwei Geräten geändert. Nichts wird verschoben, bis Sie wählen.",
  changedOn: (sides) =>
    sides.every((s) => s.k === "devices")
      ? `Auf ${list("de", sides.map(sideName))} geändert. Wählen Sie, was bleibt.`
      : `Es gibt mehrere Versionen: ${sides.map(sideName).join("; ")}. Wählen Sie, was bleibt.`,
  sideName,
  side,
  either: (sides) => sides.map(side).join(" oder "),
  keep: (s) => (s.k === "devices" ? `${sideName(s)} behalten` : `Behalten: ${sideName(s)}`),
  keepOther: "Andere Version behalten",
  showMoves: "Zeigen, was verschoben wird",
  pushFromPredecessors: "Einträge verschieben, wenn ihre Vorgänger es verlangen",
  returnPushed: "Einträge zurücksetzen, die durch die andere Seite verschoben wurden",
  perItem: "Für jeden Eintrag einzeln wählen",
  asKept: "Wie die behaltene Seite",
  pickDropped: (u) => `Ihre Wahl für ${pickOf(u)} gilt nicht mehr.`,
  conflicts,
  goToFirst: "Zum ersten Konflikt",
  held: (n) => `${amount(n)} zurückgehalten`,
  subject,
  line: (u, value) => `${subject(u)}: ${value}`,
  stopped: (reason, item) => `Halt bei ${q(item)} (${stopReason[reason]})`,
  summary: (moves, broken) => `verschiebt ${items(moves)}${broken > 0 ? ` · ${conflicts(broken)}` : ""}`,
  outcome: (item, before, after, shift) => {
    const dates = `${item}  ${before ?? unscheduled} → ${after ?? unscheduled}`;
    if (before === null || after === null) return dates;
    return `${dates} · ${shift === 0 ? "unverändert" : `${shift < 0 ? "" : "+"}${workingDays(shift)}`}`;
  },
  notInGroup: "Nicht in einer Gruppe",
  value: {
    inTrash: "im Papierkorb",
    inPlan: "im Plan",
    schedule: (start, dur, as) =>
      [start === null ? unscheduled : `ab ${start}`, ...(dur === 0 ? [] : [workingDays(dur)]), ...(as === "todo" ? [] : [status[as]])].join(" · "),
    place: (group) => (group === null ? "auf der obersten Ebene" : `in ${q(group)}`),
    references: (refs) => (refs.length === 0 ? "keine Referenzen" : `${count(refs.length, "Referenz", "Referenzen")}: ${refs.join(", ")}`),
    noLink: "keine Verknüpfung",
    link: (type, lag) => (lag === 0 ? type : `${type} ${signed(lag)} T`),
    region: (name) => (name === null ? "keine Feiertagsregion" : `Feiertagsregion ${name}`),
    noClosure: "keine Betriebsferien",
    closure: (span, name) => `Betriebsferien ${span} ${q(name)}`,
    notTuned: "nicht angepasst",
    dayOff: (name) => `freier Tag ${q(name)}`,
    workDay: "Arbeitstag",
    countedOff: "zählt als freier Tag",
    noHolidays: (year) => `${year}: keine Feiertagsdaten`,
    holidays: (year, days, source) => `${year}: ${count(days, "Tag", "Tage")} aus ${source}`,
    calendarLink: "einem Kalenderlink",
    baseline: (name) => (name === null ? gone : `Basisplan ${q(name)}`),
    stands: "diese Änderung bleibt bestehen",
    undone: (lbl) => `diese Änderung wird rückgängig gemacht: ${label.recorded(lbl)}`,
    step: (s) => (s === null ? gone : [`Schritt ${q(s.name)}`, colours[s.colour], ...(s.completes ? ["schliesst Einträge ab"] : []), ...(s.limit === null ? [] : [`Limit ${s.limit}`])].join(" · ")),
    noStep: "ohne Schritt",
    inStep: (name) => (name === null ? "in einem entfernten Schritt" : `im Schritt ${q(name)}`),
    outlineOrder: "im Board in der Reihenfolge der Gliederung",
    byHand: "im Board von Hand platziert",
    person: (p) => (p === null ? gone : `Person ${q(p.name)} · ${p.initials} · ${colours[p.colour]}`),
    assigned: (names, former) =>
      names.length === 0 && former === 0
        ? "nicht zugewiesen"
        : `zuständig: ${list("de", [...names.map(q), ...(former === 0 ? [] : [former === 1 ? "eine ehemalige Person" : `${amount(former)} ehemalige Personen`])])}`,
    defaults: (d) => [count(d.days, "Tag", "Tage"), d.dated ? "mit Terminen" : unscheduled, defaultWho(d.who), defaultGroup(d.group), defaultStep(d.step)].join(" · "),
  },
  fix: {
    dayOff: (shownFrom) => `Beginnt an einem freien Tag – angezeigt ab ${shownFrom}`,
    snap: "Auf den nächsten Arbeitstag verschieben",
    loop: (from) => `Die Verknüpfung von ${q(from)} ist Teil eines Kreises.`,
    removeLink: "Verknüpfung entfernen",
    shorten: (lag) => `Abstand auf ${amount(lag)} verkürzen`,
    early: (from) => `Beginnt früher, als die Verknüpfung von ${q(from)} erlaubt.`,
    openChoice: "Entscheidung öffnen",
    push: (item, day) => `${q(item)} auf den ${day} verschieben`,
  },
};
