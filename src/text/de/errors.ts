import { namesNoTime, rateWait } from "../../sync/rateWait";
import type { ErrorsText } from "../en/errors";

type German = string | ((message: string) => string);

const later = (message: string): string => {
  if (namesNoTime(message)) return "Versuchen Sie es später erneut.";
  const wait = rateWait(message);
  if (wait === null) return "WebBoard versucht es wieder.";
  const minutes = Math.round(wait / 60_000);
  return `Versuchen Sie es in ${minutes === 1 ? "1 Minute" : `${minutes} Minuten`} erneut.`;
};

const OTHER_HOST = "Dieses WebBoard synchronisiert nur mit webboard.rokass.org.";
const UNREACHABLE = "Der Sync-Server ist nicht erreichbar oder hat unerwartet geantwortet.";
const REFUSED = "Der Sync-Server hat die Anfrage abgelehnt.";

export const ACCOUNT_ENDING = "This account is being deleted.";
export const NO_SHARE_KEY = "This computer has no key for the shared plan. Ask its owner for a new invitation.";

const orAccountEnding =
  (plan: string) =>
  (message: string): string =>
    message === ACCOUNT_ENDING ? "Dieses Sync-Konto wird gelöscht." : plan;

export const BY_CODE: Readonly<Record<string, German>> = {
  "app.native": "WebBoard erreicht seinen Android-Teil nicht. Starten Sie WebBoard neu.",
  "app.setup": "WebBoard hat seinen Datenordner nicht gefunden.",
  "back.listen": "Die Zurück-Taste funktioniert erst nach einem Neustart von WebBoard wieder.",
  "device.corrupt": "Die Datei device.json mit der Kennung dieses Geräts ist beschädigt.",
  "device.io": "Die Kennung dieses Geräts konnte nicht gelesen oder gespeichert werden.",
  "device.menu": "Die Menüleiste liess sich nicht neu aufbauen.",
  "file.io": "Die Datei konnte nicht gelesen oder geschrieben werden.",
  "holidays.http": "Die Feiertagsquelle hat einen Fehler gemeldet, oder die Adresse des Kalenders stimmt nicht.",
  "holidays.io": "Die geladenen Feiertage konnten auf diesem Gerät nicht gelesen oder gespeichert werden.",
  "holidays.offline": "Die Feiertagsquelle ist nicht erreichbar. Prüfen Sie die Internetverbindung.",
  "holidays.out_of_range": "Die Feiertagsquelle enthält dieses Jahr nicht.",
  "holidays.parse": "WebBoard kann die Antwort der Feiertagsquelle nicht lesen.",
  "holidays.rate_limited": "Die Feiertagsquelle bittet um eine Pause. Versuchen Sie es später erneut.",
  "holidays.unsupported": "Die Feiertagsquelle kennt diese Region nicht.",
  "keychain.io": "Der Schlüsselbund dieses Geräts hat einen Fehler gemeldet.",
  "keychain.missing": (message) =>
    message === NO_SHARE_KEY
      ? "Auf diesem Gerät fehlt der Schlüssel für den geteilten Plan. Bitten Sie die Besitzerin oder den Besitzer um eine neue Einladung."
      : "Auf diesem Gerät fehlt der Schlüssel für die Synchronisierung. Verbinden Sie das Gerät mit einem neuen Code.",
  "keychain.unavailable": "Der Schlüsselbund dieses Geräts ist gesperrt oder nicht verfügbar. Entsperren Sie ihn und versuchen Sie es erneut.",
  "leave.refused": "WebBoard konnte nicht in den Hintergrund wechseln.",
  "licence.device_removed":
    "Dieses Gerät wurde aus dem Sync-Konto entfernt, zu dem der Kauf gehört. Wählen Sie auf einem Gerät mit diesem Konto «Gerät hinzufügen» und geben Sie den Kopplungscode hier ein.",
  "licence.first_space": "Dieses Gerät synchronisiert in einem Space, der kein Abo braucht. Hier gibt es nichts zu kaufen oder wiederherzustellen.",
  "licence.held_elsewhere":
    "Dieser Kauf gehört zu einem anderen Sync-Konto. Wählen Sie auf einem Gerät mit diesem Konto «Gerät hinzufügen» und geben Sie den Kopplungscode hier ein.",
  "licence.link_choice":
    "Dieser Kauf wurde für ein Sync-Konto gemacht, das ein anderes Gerät verwendet. Wählen Sie dort «Gerät hinzufügen» und geben Sie den Kopplungscode hier ein.",
  "licence.link_needed":
    "Dieser Kauf wurde für ein Sync-Konto gemacht, das ein anderes Gerät verwendet. Wählen Sie dort «Gerät hinzufügen» und geben Sie den Kopplungscode hier ein.",
  "licence.network": "Der App Store ist nicht erreichbar. Prüfen Sie die Verbindung und versuchen Sie es erneut.",
  "licence.not_allowed": "Käufe sind auf diesem Gerät nicht erlaubt. Prüfen Sie die Beschränkungen in der Bildschirmzeit.",
  "licence.platform": "Abos gibt es nur in der App-Store-Version von WebBoard.",
  "licence.server_error":
    "Der Sync-Server konnte den Kauf noch nicht übernehmen. Der App Store bewahrt ihn auf, und WebBoard sendet ihn erneut, wenn Sie es wieder versuchen oder die App starten.",
  "licence.server_unreachable":
    "Der Sync-Server hat nicht geantwortet, deshalb gilt der Kauf noch nicht. Der App Store bewahrt ihn auf, und WebBoard sendet ihn erneut, wenn Sie es wieder versuchen oder die App starten.",
  "licence.stale_proof":
    "Der App Store hat diesem Gerät eine alte Kopie des Kaufs gegeben. Prüfen Sie, ob das Gerät online ist, und stellen Sie Ihre Käufe dann erneut wieder her.",
  "licence.system": "Der App Store hat ein Problem gemeldet.",
  "licence.unavailable": "Der App Store bietet das zurzeit nicht an.",
  "licence.unverified": "Der App Store hat einen Kauf gesendet, der sich nicht bestätigen liess. Er gilt deshalb nicht.",
  "link.failed": "Der Link konnte nicht geöffnet werden.",
  "print.failed": "Der Druckdialog konnte nicht geöffnet werden.",
  "settings.corrupt": "Die gespeicherten Einstellungen dieses Geräts sind beschädigt.",
  "settings.io": "Die Einstellungen konnten auf diesem Gerät nicht gelesen oder gespeichert werden.",
  "share.access_ended": "Ihr Zugriff auf den geteilten Plan ist beendet.",
  "share.account_full": "Dieses Sync-Konto hat keinen Platz mehr für einen weiteren geteilten Plan. Löschen Sie Pläne, die Sie nicht mehr brauchen, endgültig und teilen Sie den Plan dann erneut.",
  "share.already_shared": "Dieser Plan ist schon geteilt.",
  "share.bad_code": "Der Einladungscode ist falsch, schon verwendet oder abgelaufen.",
  "share.claim_lost": "Der Einladungscode ist verbraucht. Bitten Sie die Besitzerin oder den Besitzer um einen neuen.",
  "share.corrupt": "Die Datei shares.json mit der Liste der geteilten Pläne ist beschädigt.",
  "share.ended": "Dieser Plan wird nicht mehr geteilt.",
  "share.host": OTHER_HOST,
  "share.http": UNREACHABLE,
  "share.io": "Die Angaben zu den geteilten Plänen konnten auf diesem Gerät nicht gelesen oder gespeichert werden.",
  "share.lapsed": "Das Abo der Besitzerin oder des Besitzers ist abgelaufen.",
  "share.limit": "Die Höchstzahl an geteilten Plänen, Personen, Geräten oder Einladungen ist erreicht.",
  "share.not_found": "Diese Einladung, diese Person oder dieses Gerät gibt es nicht mehr.",
  "share.not_owner": "Das kann nur die Besitzerin oder der Besitzer des Plans.",
  "share.old_server": "Der Sync-Server sendet noch keine Namen.",
  "share.own_plan": "Dieser Plan gehört schon Ihnen.",
  "share.owner_device": "Sie besitzen diesen Plan. Auf Ihren eigenen Geräten brauchen Sie keinen Einladungscode.",
  "share.pending": (message) => `Der Sync-Server räumt eine frühere Freigabe dieses Plans noch auf. ${later(message)}`,
  "share.plan_gone": orAccountEnding("Dieser Plan wurde endgültig gelöscht."),
  "share.purge_pending": "Der Plan wird nicht mehr geteilt, aber der Sync-Server hat seine Kopie noch nicht gelöscht. Er versucht es weiter.",
  "share.rate_limited": (message) => `Der Sync-Server bittet um eine Pause. ${later(message)}`,
  "share.refused": REFUSED,
  "share.revoked": "Dieses Gerät wurde aus dem geteilten Plan entfernt.",
  "share.space_revoked": "Dieses Gerät wurde aus Ihrem Space entfernt.",
  "share.space_unauthorized": "Dieses Gerät ist in Ihrem Space nicht mehr angemeldet. Richten Sie die Synchronisierung erneut ein.",
  "share.unauthorized": "Dieses Gerät ist im geteilten Plan nicht bekannt. Bitten Sie die Besitzerin oder den Besitzer um eine neue Einladung.",
  "share.unknown": "Dieser geteilte Plan ist auf diesem Gerät nicht bekannt.",
  "share.unsynced": "Die Änderung am geteilten Plan ist gemacht, aber vielleicht nicht dauerhaft auf diesem Gerät gespeichert.",
  "share.untold": "Die Änderung ist gemacht, aber verbundene Geräte wissen noch nichts davon. Der Sync-Server versucht es weiter.",
  "share.update_required": "Dieses WebBoard ist zu alt für den Sync-Server. Aktualisieren Sie es.",
  "share.wrong_share": "Dieses Gerät gehört nicht zu diesem geteilten Plan.",
  "store.corrupt": "Daten, die WebBoard auf diesem Gerät gespeichert hat, sind beschädigt.",
  "store.foreign": "Im Datenordner liegt etwas, das nicht von WebBoard stammt.",
  "store.io": "WebBoard konnte auf diesem Gerät nicht lesen oder speichern.",
  "store.locked": "Der Plan oder die Planliste wird gerade benutzt oder noch gespeichert. Schliessen Sie ein zweites WebBoard, falls eines läuft, und versuchen Sie es erneut.",
  "store.not_a_plan": "Nur ein Plan lässt sich löschen, die Planlisten bleiben.",
  "store.unsynced": "Der Plan ist gelöscht, aber das Gerät hat das Löschen vielleicht nicht dauerhaft gespeichert.",
  "sync.apple_key_refused": "Apple hat den App-Store-Schlüssel des Sync-Servers abgelehnt.",
  "sync.apple_not_configured": "Dem Sync-Server fehlt der App-Store-Schlüssel.",
  "sync.bad_code": "Der Kopplungscode ist falsch, schon verwendet oder abgelaufen.",
  "sync.bad_proof": "Der App Store bestätigt diesen Kauf nicht.",
  "sync.device_limit": "Dieses Konto hat die Höchstzahl an Geräten. Entfernen Sie zuerst ein anderes Gerät.",
  "sync.device_removed": "Dieses Gerät wurde aus dem Sync-Konto entfernt.",
  "sync.forbidden": REFUSED,
  "sync.gone": orAccountEnding("Dieser Plan wurde auf einem anderen Gerät endgültig gelöscht."),
  "sync.held_elsewhere": "Dieser Kauf gehört zu einem anderen Sync-Konto.",
  "sync.host": OTHER_HOST,
  "sync.http": UNREACHABLE,
  "sync.io": "Der Stand der Synchronisierung konnte auf diesem Gerät nicht gelesen oder gespeichert werden.",
  "sync.lapsed": "Dieses Konto hat kein WebBoard Sync. Schliessen Sie ein Abo ab oder stellen Sie Ihre Käufe wieder her.",
  "sync.link_choice": "Dieser Kauf wurde für ein Sync-Konto gemacht, das ein anderes Gerät verwendet.",
  "sync.link_needed": "Dieser Kauf wurde für ein Sync-Konto gemacht, das ein anderes Gerät verwendet.",
  "sync.not_configured": "Auf dem Server ist die Synchronisierung nicht eingerichtet.",
  "sync.not_joined": "Dieses Gerät ist noch in keinem Space. Richten Sie die Synchronisierung ein oder verbinden Sie es mit einem Code.",
  "sync.off": "Die Synchronisierung ist auf diesem Gerät nicht eingeschaltet.",
  "sync.purge_pending": "Der Plan ist gelöscht, aber der Sync-Server hat seinen Verlauf noch nicht entfernt. Er versucht es jede Minute.",
  "sync.rate_limited": (message) => `Der Sync-Server bittet um eine Pause. ${later(message)}`,
  "sync.refused": REFUSED,
  "sync.revoked": "Dieses Gerät wurde aus dem Space entfernt.",
  "sync.server_error": "Der Sync-Server hat einen Fehler gemeldet.",
  "sync.stale_proof": "Die Kopie des Kaufs stammt aus einer früheren Periode.",
  "sync.too_many_plans": "Dieses Gerät hat die Höchstzahl an Plänen. Löschen Sie zuerst einen Plan endgültig im Papierkorb.",
  "sync.unauthorized": "Der Einrichtungsschlüssel ist falsch, oder dieses Gerät ist nicht im Space.",
  "sync.unknown_account": "Dieses Gerät ist im Space nicht bekannt. Richten Sie die Synchronisierung erneut ein.",
  "sync.unknown_plan": "Der Sync-Server kennt diesen Plan noch nicht. Lassen Sie ihn synchronisieren und löschen Sie ihn dann erneut.",
  "sync.update_required": "Dieses WebBoard ist zu alt für den Sync-Server. Aktualisieren Sie es.",
  "sync.unsynced": "Das Gerät ist verbunden, aber das ist vielleicht nicht dauerhaft gespeichert. Ist die Synchronisierung nach dem nächsten Start aus, richten Sie sie erneut ein.",
  "sync.wrong_account": "Dieses Gerät gehört nicht zu diesem Sync-Konto.",
  "templates.corrupt": "Die gespeicherten Vorlagen sind beschädigt.",
  "templates.io": "Die Vorlagen konnten auf diesem Gerät nicht gelesen oder gespeichert werden.",
};

const byCode = (code: string, message: string): string => {
  const said = Object.prototype.hasOwnProperty.call(BY_CODE, code) ? BY_CODE[code] : null;
  if (said === null) return `Unerwarteter Fehler (${code}): ${message}`;
  return typeof said === "string" ? said : said(message);
};

const tooOld = "Dieses WebBoard ist zu alt für den Sync-Server. Ihre Pläne bleiben auf diesem Gerät.";

export const errors: ErrorsText = {
  byCode,
  store: byCode,
  updateRequired: {
    self: `${tooOld} Öffnen Sie in den Einstellungen «Allgemein» und suchen Sie dort nach Aktualisierungen.`,
    store: `${tooOld} Aktualisieren Sie WebBoard im App Store.`,
    "snap-store": `${tooOld} Aktualisieren Sie WebBoard im Snap Store.`,
    "microsoft-store": `${tooOld} Aktualisieren Sie WebBoard im Microsoft Store.`,
    website: `${tooOld} Installieren Sie die neue Version von rokass.org.`,
    none: `${tooOld} Dies ist eine Entwicklungskopie. Erstellen Sie eine neuere.`,
  },
  damagedList: () => "Die Planliste auf diesem Gerät ist beschädigt.",
  whole: (text, original) => `${text} (${original})`,
};
