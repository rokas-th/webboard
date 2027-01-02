import { describe, expect, it } from "vitest";
import { labelOf, sayLabel, writeLabel, type Label } from "../actions/logLabel";
import { guessColumns } from "../import/table/columns";
import { fmtNear, type DateStyle } from "../domain/dates";
import { de } from "./de";
import type { LeftOut } from "./en/pick";

const STYLE: DateStyle = { format: "system", order: "dm-de" };

const TODAY = "2026-11-09";

const near = (day: string): string => fmtNear(day, TODAY, STYLE);

const say = (l: Label): string => sayLabel(l, de.actions.label);

const SURVEY = { k: "item", name: "Survey" } as const;

const MAC = { id: "d1", name: "Mac", earlier: false } as const;

describe("a German label", () => {
  it.each<[Label, string]>([
    [labelOf("moved", SURVEY, 3), "«Survey» um 3 Arbeitstage nach hinten verschoben"],
    [labelOf("moved", { k: "items", n: 4 }, -1), "4 Einträge um 1 Arbeitstag nach vorne verschoben"],
    [labelOf("added", "task", "Survey"), "Aufgabe «Survey» hinzugefügt"],
    [labelOf("renamed", "Survey", "Dome"), "«Survey» in «Dome» umbenannt"],
    [labelOf("scheduled", "Survey", { y: null, m: 11, d: 3 }), "«Survey» ab 3. Nov. eingeplant"],
    [labelOf("scheduled", "Survey", { y: 2027, m: 3, d: 1 }), "«Survey» ab 1. März 2027 eingeplant"],
    [labelOf("scheduled", "Survey", { y: null, m: 2, d: 29 }), "«Survey» ab 29. Feb. eingeplant"],
    [labelOf("snapped", "Survey", { y: null, m: 11, d: 3 }), "«Survey» auf den ersten Arbeitstag (3. Nov.) verschoben"],
    [labelOf("linked", "Survey", "Dome", "FS"), "«Survey» → «Dome» verknüpft (FS)"],
    [labelOf("unlinked", "Survey", "Dome"), "Verknüpfung «Survey» → «Dome» entfernt"],
    [labelOf("stepCompletes", "Review", false), "Der Schritt «Review» schliesst keine Einträge mehr ab"],
    [labelOf("keptOf", [MAC], { k: "several", of: [{ k: "calendar" }, { k: "planName" }] }), "Version von Mac behalten: der Arbeitskalender und der Name des Plans"],
    [[...labelOf("keptSo", [MAC]), ...labelOf("recorded", "Aufgabe «Survey» hinzugefügt"), ...labelOf("stays", true)], "Version von Mac behalten: Aufgabe «Survey» hinzugefügt – bleibt bestehen"],
    [[...labelOf("keptWhere"), ...labelOf("sideStarts", "Survey", { y: null, m: 11, d: 3 }, 1)], "Version behalten: «Survey» ab 3. Nov. eingeplant, 1 Eintrag verschiebt sich"],
    [[...labelOf("moved", SURVEY, 1), ...labelOf("pushed", 2, [{ reason: "done", name: "Dome" }, { reason: "held", name: "Mast" }])], "«Survey» um 1 Arbeitstag nach hinten verschoben; 2 Einträge verschoben, Halt bei «Dome» (erledigt) und einem weiteren"],
  ])("%j", (label, text) => {
    expect(say(label)).toBe(text);
  });

  it("shows the steps nobody renamed in German, while the plan keeps the English label", () => {
    const labels: readonly Label[] = [labelOf("toStep", SURVEY, "Later"), labelOf("stepColoured", "Now", "amber"), labelOf("defaultStep", "Next"), labelOf("keptOf", [MAC], { k: "step", name: "Done", removed: false })];
    expect(labels.map(say)).toEqual([
      "«Survey» in den Schritt «Später» verschoben",
      "Farbe von «Jetzt» auf Bernstein geändert",
      "Neue Einträge ohne Termine kommen jetzt in den Schritt «Als Nächstes»",
      "Version von Mac behalten: der Schritt «Erledigt»",
    ]);
    expect(labels.map(writeLabel)).toEqual(["Moved “Survey” to “Later”", "Coloured step “Now” amber", "New undated items now go to “Next”", "Kept the Mac version of the step “Done”"]);
  });

  it("leaves a task called like a step alone", () => {
    expect(say(labelOf("trashed", { k: "item", name: "Later" }))).toBe("«Later» in den Papierkorb verschoben");
  });
});

describe("a German sentence with a date", () => {
  it("says it as a German would", () => {
    const { why } = de.panel.links;
    expect([
      why.early(near("2026-11-09"), near("2026-11-10")),
      why.held({ start: near("2026-11-09"), from: "Survey", type: "FS", counted: near("2026-11-05"), lag: 2, others: ["Dome"] }),
      de.choices.fix.push("Survey", near("2027-01-04")),
      de.common.entry.endBeforeStart(near("2026-12-24")),
    ]).toEqual([
      "Beginnt am 9. Nov., aber die Verknüpfungen verlangen den 10. Nov. oder später.",
      "Beginnt am 9. Nov., weil «Survey» am 5. Nov. endet und dieser Eintrag 2 Arbeitstage danach beginnt. «Dome» bestimmt denselben Termin.",
      "«Survey» auf den 4. Jan. 2027 verschieben",
      "Das Ende darf nicht vor dem Start am 24. Dez. liegen.",
    ]);
  });
});

describe("a German sentence around an error", () => {
  const own = { name: "MESA 1.0", elsewhere: null, unsynced: true, unread: null };

  it.each([
    ["Die Datei fehlt. (Disk full.)", "Die Datei fehlt. (Disk full.)"],
    ["Disk full", "Disk full."],
    ["Disk full.", "Disk full."],
  ])("puts %s in a sentence of its own", (why, said) => {
    expect(de.plans.filesKept(own, why)).toBe(
      `«MESA 1.0» wurde endgültig gelöscht, samt Änderungen, die noch nicht synchronisiert waren. Seine Dateien auf diesem Gerät liessen sich aber nicht entfernen. ${said} Starten Sie WebBoard neu, um es erneut zu versuchen.`,
    );
  });
});

describe("German sentences about a settled choice", () => {
  it("name what was decided and what is left", () => {
    const { settled, settledItems } = de.actions.sentence;
    expect([settled({ k: "step", name: "Später", removed: false }), settled({ k: "several", of: [{ k: "calendar" }, { k: "planName" }] }), settledItems(SURVEY, 0), settledItems({ k: "items", n: 2 }, 1)]).toEqual([
      "Die Entscheidung über den Schritt «Später» ist getroffen.",
      "Die Entscheidung über den Arbeitskalender und den Namen des Plans ist getroffen.",
      "Die Entscheidung über «Survey» ist getroffen; es ist nichts mehr offen.",
      "Die Entscheidung über 2 Einträge ist getroffen; offen ist noch 1 Eintrag.",
    ]);
  });
});

describe("German sentences for one side of a choice", () => {
  it("name a device, a start and a removed step", () => {
    expect([
      de.choices.changedOn([{ k: "devices", of: [MAC] }, { k: "devices", of: [{ id: "ab12cd34", name: null, earlier: true }] }]),
      de.choices.keep({ k: "devices", of: [MAC] }),
      de.choices.keep({ k: "start", item: "Survey", start: null, moves: 2 }),
      de.choices.pickDropped({ k: "step", name: null }),
      de.choices.line({ k: "calendar" }, de.choices.value.notTuned),
    ]).toEqual([
      "Auf Mac und Gerät ab12 (frühere Kopie) geändert. Wählen Sie, was bleibt.",
      "Mac behalten",
      "Behalten: «Survey» ohne Start, 2 Einträge verschieben sich",
      "Ihre Wahl für einen entfernten Schritt gilt nicht mehr.",
      "Arbeitskalender: nicht angepasst",
    ]);
  });
});

describe("German sentences around a recorded label", () => {
  it("say the label in German", () => {
    const lbl = "Undid: Renamed “Survey” to “Dome”";
    expect([de.choices.keep({ k: "action", lbl }), de.choices.sideName({ k: "action", lbl }), de.choices.value.undone(lbl)]).toEqual([
      "Behalten: Rückgängig gemacht: «Survey» in «Dome» umbenannt",
      "Rückgängig gemacht: «Survey» in «Dome» umbenannt",
      "diese Änderung wird rückgängig gemacht: Rückgängig gemacht: «Survey» in «Dome» umbenannt",
    ]);
  });
});

describe("German words that name something on screen", () => {
  const { actions, board, common, errors, filter, list, names, panel, people, plans, settings, share, shell, sync } = de;

  it.each<[string, readonly string[]]>([
    [common.entry.emptyPlan, [shell.toolbar.new]],
    [people.mineNeedsMe, [filter.only.mine, settings.row.general.me, `${settings.title} › ${settings.section.general}`]],
    [plans.templates.keeps, [settings.files.backUp]],
    [errors.byCode("licence.held_elsewhere", "raw"), [sync.store.addDevice]],
    [errors.byCode("licence.held_elsewhere", "raw"), [sync.pane.pair]],
    [board.workflow.listFoot, [settings.edit]],
    [board.workflow.editFoot, [settings.done]],
    [people.listFoot, [settings.edit]],
    [people.editFoot, [settings.done]],
    [actions.sentence.trashUndo, [common.undo]],
    [actions.refusal.doneSetProgress("Survey"), [panel.item.statuses.doing]],
    [filter.noneFits, [filter.clear]],
    [list.sortedRefusal(["Status"]), [list.byHand]],
    [settings.unreadable, [settings.section.general]],
    [settings.danger.deleteLine, [plans.list.deleteForever]],
    [settings.general.meHint("MESA 1.0"), [filter.only.mine, filter.more]],
    [settings.general.languageHint, [common.undo, settings.section.theme]],
    [share.addDeviceHint, [share.open]],
    [sync.store.codeInvite, [share.open]],
    [sync.store.codeWhere, [sync.pane.pair]],
    [sync.store.codeWhere, [sync.store.addDevice]],
    [shell.update.notesKept, [common.undo]],
    [filter.view.nameReserved(names.allTasks), [names.allTasks]],
  ])("%s", (sentence, named) => {
    named.forEach((word) => expect(sentence).toContain(`«${word}»`));
  });

  it("tell a task that waits from a task that others wait for", () => {
    expect([filter.only.blocked, filter.hint.blocked, panel.links.heading.blocks]).toEqual(["Wartend", "Wartet auf einen Vorgänger, der nicht erledigt ist", "Blockiert"]);
  });

  it("are the same in the menu, the dialog and the settings", () => {
    expect(settings.section["working-time"]).toBe(panel.plan.workingTime);
    expect(settings.section.baselines).toBe(panel.baselines.title);
    expect(settings.person.initials).toBe(people.head.initials);
    expect(settings.row.danger).toEqual({ trash: plans.list.toTrash, delete: plans.list.deleteForever });
    expect([list.column.assignees, list.csvColumn.deps, list.csvColumn.blocks]).toEqual([people.assignees, panel.links.heading.waits, panel.links.heading.blocks]);
    expect([sync.form.code, sync.store.linkCode]).toEqual(["Kopplungscode", "Kopplungscode"]);
  });
});

describe("German sentences about several tasks", () => {
  const { pick } = de;
  const three = { n: 3, groups: false };
  const undated: LeftOut = { name: "Dome", reason: "noDates" };
  const group: LeftOut = { name: "Site", reason: "group" };

  it("say what happened, and what was left out", () => {
    expect([
      pick.stepDone(three, "Später") + de.actions.label.pushed(2, [{ reason: "done", name: "Mast" }]) + pick.leftOut([undated], "step"),
      pick.moved({ n: 1, groups: true }, -1, 5) + pick.leftOut([undated, group, group], "step"),
      pick.moved(three, 5, 5),
      pick.moved(three, 10, 5),
      pick.moved(three, -3, 5),
      pick.assigned(three, "Mira"),
      pick.nothingChanged([group], "assignees"),
      pick.gone(1),
      pick.gone(2),
      pick.trashedElsewhere(2),
    ]).toEqual([
      "3 Aufgaben in den Schritt «Später» verschoben; 2 Einträge verschoben, Halt bei «Mast» (erledigt). «Dome» wurde ausgelassen: Der Eintrag hat keine Termine",
      "1 Eintrag um 1 Tag nach vorne verschoben. 3 Einträge wurden ausgelassen: 1 hat keine Termine; 2 sind Gruppen",
      "3 Aufgaben um 1 Woche nach hinten verschoben",
      "3 Aufgaben um 2 Wochen nach hinten verschoben",
      "3 Aufgaben um 3 Arbeitstage nach vorne verschoben",
      "3 Aufgaben «Mira» zugewiesen",
      "Nichts wurde geändert: Gruppen haben keine zuständigen Personen.",
      "1 Eintrag wurde ausgelassen, weil er nicht mehr im Plan ist",
      "2 Einträge wurden ausgelassen, weil sie nicht mehr im Plan sind",
      "2 ausgewählte Aufgaben wurden auf einem anderen Gerät in den Papierkorb verschoben. Dort können Sie sie wiederherstellen.",
    ]);
  });
});

describe("German sentences about people who are invited", () => {
  it("fit a person, a device and somebody without a name", () => {
    const { inviteCancelOf, inviteCanceled } = de.share;
    const all = [{ k: "person", name: "Mira" }, { k: "person", name: null }, { k: "device", of: "Mira" }, { k: "device", of: null }] as const;
    expect(all.map(inviteCancelOf)).toEqual([
      "Einladung für Mira zurückziehen",
      "Einladung ohne Namen zurückziehen",
      "Einladung für ein weiteres Gerät von Mira zurückziehen",
      "Einladung für ein weiteres Gerät zurückziehen",
    ]);
    expect(all.map(inviteCanceled)).toEqual([
      "Einladung für Mira zurückgezogen",
      "Einladung ohne Namen zurückgezogen",
      "Einladung für ein weiteres Gerät von Mira zurückgezogen",
      "Einladung für ein weiteres Gerät zurückgezogen",
    ]);
  });
});

describe("German sentences about files, dates and errors", () => {
  it("count and end as a German sentence does", () => {
    const { files, import: table, settings, shell, sync } = de;
    expect([
      files.ics.exported(1, "Meilensteine.ics", 1),
      files.backup.made(3, "Sicherung.zip", 1, null, []),
      files.damaged(files.damage.headerUnreadable("bad token")),
      table.row.dayOff(3, "Survey", near("2026-12-24"), near("2026-12-28")),
      table.dialog.missing([2028, 2029, 2030, 2032]),
      table.table.missingSteps(["Review"], "Jetzt"),
      settings.general.todayReads(near("2026-12-24")),
      settings.look.textSizeFailed("Die Datei fehlt. (Disk full.)", "small"),
      shell.version.downloading("0.2.0", 40),
      sync.access.grace(near("2026-12-24")),
      sync.fault.resetThenJoin("Disk full"),
    ]).toEqual([
      "1 Meilenstein in Meilensteine.ics exportiert. 1 Meilenstein ohne Datum wurde ausgelassen.",
      "3 Pläne in Sicherung.zip gesichert. 1 Plan enthält Änderungen, die diese App noch nicht lesen kann. Der Import lehnt ihn ab, bis sie geklärt sind.",
      "Diese Datei ist beschädigt: Der Dateikopf ist nicht lesbar: bad token.",
      "Zeile 3, «Survey»: Der Start am 24. Dez. ist ein freier Tag und wird auf den 28. Dez. verschoben.",
      "Die Feiertage für 2028 bis 2030 und 2032 konnten nicht geladen werden. Die Tage sind ohne sie gezählt.",
      "Den Schritt «Review» gibt es in diesem Plan nicht. Seine Aufgaben kommen in den Schritt «Jetzt».",
      "Heute wird als 24. Dez. angezeigt.",
      "Die Textgrösse konnte nicht geändert werden: Die Datei fehlt. (Disk full.) Die Seite bleibt bei «Klein».",
      "0.2.0 wird geladen… 40 %",
      "Die letzte Zahlung ist fehlgeschlagen; der App Store versucht es erneut. Bis zum 24. Dez. ist bezahlt.",
      "Disk full. Setzen Sie die Synchronisierung zurück und verbinden Sie das Gerät dann erneut mit einem Code.",
    ]);
  });
});

describe("a short German text", () => {
  it("names closures only when there are some, and never calls them Ferien", () => {
    const zurich = { src: "openholidays", country: "CH", subdivision: "CH-ZH" } as const;
    expect([0, 1, 2].map((n) => de.calendar.summary(zurich, "Mo–Fr", n))).toEqual(["CH-ZH · Mo–Fr", "CH-ZH · Mo–Fr · Betriebsferien: 1", "CH-ZH · Mo–Fr · Betriebsferien: 2"]);
  });

  it("names the groups of the palette by what their commands do", () => {
    const { create, edit, goTo } = de.palette.group;
    expect([create, edit, goTo]).toEqual(["Erstellen", "Bearbeiten", "Wechseln zu"]);
  });

  it("keeps the titles for taking an action back and bringing it again short enough for a phone", () => {
    expect([de.panel.history.revert, de.panel.history.bringBack]).toEqual(["Aktion zurücknehmen", "Wieder übernehmen"]);
  });

  it("puts the end of the owner's subscription where the sync chip still shows it", () => {
    expect(de.share.chip.lapsed).toBe("Abo der Besitzer/in abgelaufen");
  });
});

describe("a CSV table WebBoard wrote in German", () => {
  const { list } = de;

  it("has headings that the import knows", () => {
    const { name, step, status, assignees, start, end, days, progress, group, kind, note } = list.column;
    const heads = { name, step, status, who: assignees, start, end, days, progress, links: list.csvColumn.deps, group, kind, note };
    expect(guessColumns(Object.values(heads))).toEqual(Object.fromEntries(Object.keys(heads).map((field, i) => [field, i])));
  });

  it("has a heading of its own for each column", () => {
    const heads = [...Object.values(list.column), ...Object.values(list.csvColumn)];
    expect(new Set(heads).size).toBe(heads.length);
  });
});
