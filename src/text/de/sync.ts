import type { SyncText } from "../en/sync";
import { amount, ended, pending, quoted as q } from "./words";

const setUpAgain = "Synchronisierung erneut einrichten";

const reset = "Synchronisierung zurücksetzen";

const addDevice = "Gerät hinzufügen";

const devices = "Geräte";

const again = "Versuchen Sie es erneut.";

const oneCode = { hint: "Einmal gültig. Geben Sie ihn auf dem neuen Gerät ein.", show: "Kopplungscode zeigen", again: "Neuen Code zeigen" };

const every = (n: number, one: string, many: string): string => (n === 1 ? `pro ${one}` : `alle ${amount(n)} ${many}`);

export const sync: SyncText = {
  label: "Synchronisierung",
  open: "Synchronisierung öffnen",
  tryAgain: "Erneut versuchen",
  export: "Exportieren…",
  reset,
  pane: { setup: "Synchronisierung einrichten", join: "Mit einem Code verbinden", pair: addDevice, devices },
  phone: "Android-Telefon",
  tablet: "Android-Tablet",
  chip: {
    off: "Nur lokal",
    synced: "Synchronisiert",
    syncing: "Sync läuft",
    receiving: "Wird empfangen…",
    offline: "Offline",
    waiting: (n) => `Offline – ${pending(n)}`,
    revoked: "Gerät entfernt",
    unauthorized: `Nicht im Space – ${setUpAgain}`,
    unknownAccount: `Nicht mehr in diesem Space angemeldet – ${setUpAgain}`,
    lapsed: "Synchronisierung pausiert – Abo abgelaufen",
    keychain: "Schlüsselbund nicht verfügbar",
    stateUnread: "Der Stand der Synchronisierung auf diesem Gerät konnte nicht gelesen werden",
    listUnsaved: "Die Planliste des Space konnte auf diesem Gerät nicht gespeichert werden",
    listDamaged: "Die Planliste des Space auf diesem Gerät ist beschädigt",
    listUnread: "Die Planliste des Space auf diesem Gerät konnte nicht gelesen werden",
    notConfigured: "Auf dem Server ist die Synchronisierung nicht eingerichtet",
    failed: (why) => `Synchronisierung gestoppt: ${why}`,
    limited: "Der Server bittet um eine Pause – WebBoard versucht es wieder",
    unreachable: (time) => `Server seit ${time} nicht erreichbar`,
    storeFailed: (plan, time) => (plan === null ? `Der Server konnte seit ${time} keine Änderungen speichern` : `Der Server konnte seit ${time} keine Änderungen an ${q(plan)} speichern`),
    rejectedList: "Der Server hat eine Änderung an der Planliste abgelehnt – WebBoard aktualisieren",
    rejected: "Der Server hat eine Änderung von diesem Gerät abgelehnt – WebBoard aktualisieren",
    rejectedPlan: "Der Server hat eine Änderung von diesem Gerät abgelehnt – Plan exportieren und nach einer Aktualisierung suchen",
    listTooLarge: "Die Planliste ist zu gross zum Synchronisieren",
    tooLarge: (plan) => `Zu gross zum Synchronisieren: ${plan === null ? "ein Plan" : q(plan)}`,
    accountFull: "Kein Platz mehr im Sync-Konto",
  },
  fault: {
    tooLargeHeld: `Dieser Plan ist zu gross zum Synchronisieren. Auf diesem Gerät funktioniert er weiter, aber Änderungen daran werden nicht mehr gesendet, und Änderungen von Ihren anderen Geräten kommen hier nicht mehr an. ${q("Plan duplizieren…")} erstellt eine kleinere Kopie ohne den Verlauf, und die Kopie wird synchronisiert.`,
    tooLargeMissing: `Dieser Plan ist zu gross, um ihn an dieses Gerät zu senden. Auf einem Gerät, das ihn hat, erstellt ${q("Plan duplizieren…")} eine kleinere Kopie ohne den Verlauf, und die Kopie wird synchronisiert.`,
    tooLargeIndex: "Die Planliste ist zu gross zum Synchronisieren. Auf diesem Gerät funktionieren die Pläne weiter, aber Änderungen an der Liste werden nicht mehr gesendet, und Änderungen von Ihren anderen Geräten kommen hier nicht mehr an.",
    accountFull: "Dieses Sync-Konto hat auf dem Server keinen Platz mehr. Dieser Plan funktioniert auf diesem Gerät weiter, aber Änderungen daran werden nicht mehr gesendet, und Änderungen von Ihren anderen Geräten kommen hier nicht mehr an. Löschen Sie Pläne, die Sie nicht mehr brauchen, endgültig aus dem Papierkorb und versuchen Sie es dann erneut.",
    rejected: (plan) => `Der Server hat eine Änderung${plan === null ? "" : ` an ${q(plan)}`} von diesem Gerät abgelehnt. Aktualisieren Sie WebBoard und versuchen Sie es erneut.`,
    store: (plan) =>
      plan === null
        ? `Der Server konnte eine Änderung von diesem Gerät nicht speichern. ${again}`
        : `Der Server konnte eine Änderung an ${q(plan)} nicht speichern. Versuchen Sie es erneut; wenn es wieder geschieht, exportieren Sie den Plan.`,
    storeIndex: `Der Server konnte eine Änderung an der Planliste nicht speichern. ${again}`,
    indexGone: "Der Server meldet, dass die Planliste dieses Space gelöscht wurde. Die Synchronisierung ist gestoppt.",
    lapsed: "Die Synchronisierung ist pausiert, weil das Abo abgelaufen ist. Ihre Pläne sind weiterhin auf diesem Gerät.",
    resetThenJoin: (why) => `${ended(why)} Setzen Sie die Synchronisierung zurück und verbinden Sie das Gerät dann erneut mit einem Code.`,
    manySpaces: (ids) =>
      `Auf diesem Gerät liegen die Planlisten von ${amount(ids.length)} Spaces (${ids.join(", ")}), aber es ist mit keinem verbunden. Deshalb fehlen deren Pläne in der Liste. Verbinden Sie das Gerät mit einem Code.`,
  },
  size: {
    near: `Dieser Plan ist fast zu gross zum Synchronisieren. ${q("Plan duplizieren…")} erstellt eine kleinere Kopie ohne den Verlauf.`,
    nearShared: "Dieser geteilte Plan ist fast zu gross zum Synchronisieren. Duplizieren Sie ihn, teilen Sie die kleinere Kopie und beenden Sie die Freigabe dieses Plans.",
    nearGuest: "Dieser geteilte Plan ist fast zu gross zum Synchronisieren. Bitten Sie die Besitzerin oder den Besitzer, eine kleinere Kopie zu teilen.",
  },
  removed: "Dieses Gerät wurde aus dem Space entfernt. Seine Pläne sind schreibgeschützt. Ein Export sichert Änderungen, die der Server nie erhalten hat.",
  form: {
    server: "Adresse des Servers",
    secret: "Einrichtungsschlüssel",
    code: "Kopplungscode",
    device: "Gerätename",
    create: "Space einrichten",
    join: "Mit dem Space verbinden",
    created: "Synchronisierung eingerichtet",
    joined: "Mit dem Space verbunden",
    nameNotSaved: (done, why) => `${done}, aber der Gerätename konnte hier nicht gespeichert werden: ${ended(why)}`,
  },
  code: {
    pair: oneCode,
    link: oneCode,
    expires: (time) => `Läuft um ${time} ab`,
    expired: "Code abgelaufen",
  },
  device: {
    current: "Dieses Gerät",
    seen: (when) => `Zuletzt gesehen: ${when}`,
    joinedAs: (name) => `Verbunden als ${q(name)}`,
    remove: "Entfernen",
    removeAsk: (name) => `${q(name)} entfernen?`,
    removeText: "Das Gerät synchronisiert ab sofort nicht mehr. Seine Pläne bleiben dort, sind aber schreibgeschützt.",
    removeConfirm: "Gerät entfernen",
    removed: (name) => `${q(name)} entfernt`,
  },
  store: {
    offerTitle: "WebBoard Sync",
    benefits: [
      "Ihre Pläne auf jedem Mac, iPad und iPhone, das Sie verwenden.",
      "Änderungen kommen von selbst an, und was Sie offline ändern, folgt, sobald Sie wieder online sind.",
      "WebBoard bleibt ohne Abo kostenlos: Ihre Pläne sind immer auf Ihrem Gerät.",
    ],
    benefitShare: "Teilen Sie einzelne Pläne mit Personen, die Sie einladen. Diese brauchen kein Abo.",
    invited: "Hat Sie jemand zu einem geteilten Plan eingeladen? Dafür brauchen Sie kein Abo.",
    lapsedTitle: "Ihr Abo ist abgelaufen",
    lapsedLine:
      "Die Synchronisierung ist pausiert. Ihre Pläne sind weiterhin auf diesem Gerät und vorerst auch auf dem Server. Schliessen Sie wieder ein Abo ab, um dort weiterzumachen, wo Sie aufgehört haben.",
    erased: (date) => `Am ${date} löscht der Server seine Kopie. Die Pläne auf Ihren Geräten bleiben.`,
    eraseUnread: "An welchem Tag der Server seine Kopie löscht, liess sich nicht lesen. Die Pläne auf Ihren Geräten bleiben.",
    loadingProducts: "Preise werden im App Store abgefragt…",
    noProducts: "Der App Store hat keine Produkte geliefert.",
    retry: "Erneut versuchen",
    renewal: "Verlängert sich, bis Sie kündigen. Kündigen können Sie jederzeit in Ihrem App-Store-Konto.",
    restore: "Käufe wiederherstellen",
    refreshing: "Der App Store hat eine alte Kopie des Kaufs geliefert. Eine aktuelle wird abgefragt…",
    nothingRestored: "Der App Store hat keinen Kauf zum Wiederherstellen gefunden.",
    haveCode: "Synchronisieren Sie schon auf einem anderen Gerät? Geben Sie dessen Kopplungscode ein",
    linkCode: "Kopplungscode",
    codeWhere: `Öffnen Sie auf dem anderen Gerät in den Einstellungen die Synchronisierung und wählen Sie ${q(addDevice)}.`,
    codeUnknown: "Das ist kein Kopplungscode. Ein Kopplungscode hat 8 oder 10 Buchstaben und Ziffern.",
    codeInvite: `Das sieht nach einem Einladungscode für einen geteilten Plan aus. Wählen Sie ${q("Geteilten Plan öffnen…")} und geben Sie ihn dort ein.`,
    codeInviteElsewhere: "Das sieht nach einem Einladungscode für einen geteilten Plan aus. Geteilte Pläne lassen sich in WebBoard auf einem Computer öffnen, nicht auf einem iPhone oder iPad.",
    join: "Dieses Gerät verbinden",
    newAccountLine: "Oder eröffnen Sie mit diesem Kauf ein neues Sync-Konto. Die Pläne des anderen Kontos kommen nicht mit.",
    newAccount: "Neues Konto eröffnen",
    pendingTitle: "Warten auf Genehmigung",
    pendingLine: "Der Kauf wurde an die Person gesendet, die Ihre Familie organisiert. Die Synchronisierung beginnt von selbst, sobald der Kauf genehmigt ist. Es wurde noch nichts belastet.",
    found: "Zu diesem Apple Account gibt es schon einen Kauf von WebBoard Sync. Stellen Sie ihn wieder her, statt noch einmal zu kaufen.",
    purchaseSafe: "Ihr Kauf ist sicher.",
    oneAccount: "Um dieses Gerät mit einem Kopplungscode einem anderen Sync-Konto hinzuzufügen, löschen Sie zuerst dieses Konto.",
    checkAgain: "Erneut prüfen",
    notApproved: "Noch kein genehmigter Kauf.",
    checking: "Ihr Abo wird geprüft…",
    unreadable: "Ihr Abo konnte nicht gelesen werden.",
    signedOutTitle: "Nicht mehr angemeldet",
    signedOutLine:
      "Dieses Gerät ist nicht mehr in seinem Sync-Konto angemeldet. Setzen Sie die Synchronisierung zurück. Schliessen Sie dann ein Abo ab, stellen Sie Ihre Käufe wieder her oder geben Sie einen Kopplungscode ein. Ihre Pläne bleiben auf diesem Gerät.",
    reset,
    addDevice,
    addDeviceLine: "Mit einem Kopplungscode fügen Sie diesem Sync-Konto ein weiteres Gerät hinzu. Er ist kein Lizenzschlüssel.",
    devices,
    manage: "Abo verwalten",
    deleteAccount: "Sync-Konto löschen…",
    deleteTitle: "Das Sync-Konto löschen?",
    deleteLine: "Die Kopie auf dem Server wird jetzt gelöscht, und Ihre anderen Geräte synchronisieren nicht mehr. Die Pläne bleiben auf jedem Gerät.",
    deleteShares: "Das Teilen endet für alle Pläne, die Sie teilen. Die eingeladenen Personen behalten eine Kopie zum Lesen und Exportieren.",
    deleteSubscription: "Damit ist das Abo nicht gekündigt. Kündigen können Sie es in Ihrem App-Store-Konto.",
    deleteConfirm: "Konto löschen",
    subscribed: "Das Abo ist abgeschlossen. Die Synchronisierung ist eingeschaltet.",
    restored: "Die Käufe sind wiederhergestellt. Die Synchronisierung ist eingeschaltet.",
    joined: "Mit dem Sync-Konto verbunden",
    deleted: "Sync-Konto gelöscht",
  },
  plan: {
    "webboard.month": "WebBoard Sync, monatlich",
    "webboard.year": "WebBoard Sync, jährlich",
    "suite.month": "Alle Apps, monatlich",
    "suite.year": "Alle Apps, jährlich",
  },
  period: {
    day: (n) => every(n, "Tag", "Tage"),
    week: (n) => every(n, "Woche", "Wochen"),
    month: (n) => every(n, "Monat", "Monate"),
    year: (n) => every(n, "Jahr", "Jahre"),
  },
  access: {
    active: "Aktiv",
    renews: (date) => `Verlängert sich am ${date}`,
    ends: (date) => `Endet am ${date}`,
    grace: (date) => `Die letzte Zahlung ist fehlgeschlagen; der App Store versucht es erneut.${date === null ? "" : ` Bis zum ${date} ist bezahlt.`}`,
  },
};
