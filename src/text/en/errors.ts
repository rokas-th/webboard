import type { Widen } from "../widen";

const LICENCE: ReadonlyMap<string, string> = new Map([
  ["licence.first_space", "This device syncs in a space that needs no subscription, so there is nothing to buy or restore here."],
  ["licence.held_elsewhere", "This purchase belongs to another sync account. On a device that uses that account choose Add a device, then enter its link code here."],
  ["licence.server_unreachable", "The sync server did not answer, so the purchase is not applied yet. The App Store keeps it, and it is sent again when you retry or start the app."],
  ["licence.server_error", "The sync server could not apply the purchase yet. The App Store keeps it, and it is sent again when you retry or start the app."],
  ["licence.stale_proof", "The App Store gave this device an old copy of the purchase. Check that this device is online, then restore purchases again."],
  ["licence.device_removed", "This device was removed from the sync account that holds the purchase. On a device that uses that account choose Add a device, then enter its link code here."],
  ["licence.link_needed", "This purchase was made for a sync account that another device uses. On that device choose Add a device, then enter its link code here."],
  ["licence.link_choice", "This purchase was made for a sync account that another device uses. On that device choose Add a device, then enter its link code here."],
  ["licence.unavailable", "The App Store does not offer this at the moment."],
  ["licence.not_allowed", "Purchases are not allowed on this device. Check the restrictions in Screen Time."],
  ["licence.network", "The App Store could not be reached. Check the connection, then try again."],
  ["licence.unverified", "The App Store sent a purchase that could not be verified, so it was not applied."],
  ["licence.platform", "Subscriptions are sold only in the App Store version of WebBoard."],
]);

const tooOld = "This WebBoard is too old for the sync server. Your plans stay on this device.";

export const errors = {
  byCode: (_code: string, message: string): string => message,
  store: (code: string, message: string): string => (code === "licence.system" ? `The App Store reported a problem. ${message}` : (LICENCE.get(code) ?? message)),
  updateRequired: {
    self: `${tooOld} Open Settings, choose General and check for updates there.`,
    store: `${tooOld} Update WebBoard in the App Store.`,
    "snap-store": `${tooOld} Update WebBoard in the Snap Store.`,
    "microsoft-store": `${tooOld} Update WebBoard in the Microsoft Store.`,
    website: `${tooOld} Install the new version from rokass.org.`,
    none: `${tooOld} This is a development copy, so build a newer one.`,
  },
  damagedList: (message: string): string => message,
  whole: (text: string, original: string): string => `${text} (${original})`,
} as const;

export type ErrorsText = Widen<typeof errors>;
