import type { PeopleText } from "../en/people";
import { amount, items, quoted as q } from "./words";

const mineUntil = "«Meine» zeigt nichts, bis Sie neu wählen.";

const thisIsMe = "Das bin ich";

export const people: PeopleText = {
  assign: "Zuweisen",
  assignees: "Zuständig",
  unassigned: "Nicht zugewiesen",
  assignMore: "Zuweisen…",
  addInSettings: "Personen in den Einstellungen hinzufügen…",
  assigneesAre: (names) => `Zuständig: ${names.join(", ")}`,
  assignTo: (name) => `${name} zuweisen`,
  unassign: (name) => `${name} nicht mehr zuweisen`,
  people: "Personen",
  head: { name: "Name", initials: "Kürzel", items: "Einträge" },
  empty: "Noch keine Personen. Fügen Sie jemanden hinzu, um Aufgaben und Meilensteine zuzuweisen.",
  foot: "In dieser Reihenfolge stehen die Avatare auf den Karten. Höchstens 8 Personen pro Eintrag.",
  add: "+ Person hinzufügen",
  addRow: "Person hinzufügen",
  listFoot: "Tippen Sie auf «Bearbeiten», um Personen zu verschieben oder zu entfernen.",
  editFoot: "Ziehen Sie am Griff, um eine Person zu verschieben. Tippen Sie auf das rote Minus, um sie zu entfernen, und am Schluss auf «Fertig».",
  personTitle: "Person",
  personGone: "Diese Person ist nicht mehr in diesem Plan.",
  newPlaceholder: "Name",
  newLabel: "Name der neuen Person",
  removeRow: "Entfernen…",
  removePerson: "Person entfernen",
  remove: "Entfernen",
  giveTo: "Einträge übergeben an",
  sameName: (name) => `Mehrere Personen heissen ${q(name)}. Benennen Sie eine davon um.`,
  reorder: (name) => `${q(name)} verschieben`,
  colourOf: (name) => `Farbe von ${q(name)}`,
  nameOf: (name) => `Name von ${q(name)}`,
  initialsOf: (name) => `Kürzel von ${q(name)}`,
  removeOf: (name) => `${q(name)} entfernen`,
  removeEmpty: (name) => `${q(name)} aus diesem Plan entfernen? Der Person ist kein Eintrag zugewiesen.`,
  removeHeld: (name, n) => `${q(name)} ist für ${items(n)} zuständig. Übergeben an…`,
  trashedOfThem: (n) => `${amount(n)} davon ${n === 1 ? "ist" : "sind"} im Papierkorb.`,
  thisIsMe,
  meGone: (name) =>
    name === null ? `Die Person, die Sie als sich selbst gewählt haben, ist nicht in diesem Plan. ${mineUntil}` : `${q(name)} wurde aus den Personen dieses Plans entfernt. ${mineUntil}`,
  mineNeedsMe: `«Meine» braucht die Angabe «${thisIsMe}». Wählen Sie unter «Einstellungen › Allgemein», wer Sie sind.`,
  chooseMe: "Wählen…",
  mine: (name) => `Offene Einträge von ${name} (${thisIsMe})`,
};
