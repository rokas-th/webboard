import type { ProductAccess, StoreProduct } from "../../services/ipc";
import type { CodeWords } from "./PairPane";

export const SUBSCRIPTIONS_ADDRESS = "https://apps.apple.com/account/subscriptions";

export interface LegalUrls {
  privacy: string | null;
  terms: string | null;
}

export const LEGAL_URLS: LegalUrls = { privacy: null, terms: null };

export const STORE_TEXT = {
  offerTitle: "WebBoard Sync",
  benefits: [
    "Your plans on every Mac, iPad and iPhone you use.",
    "Changes arrive by themselves, and offline edits follow when you are back online.",
    "WebBoard stays free without it: your plans always live on your device.",
  ],
  lapsedTitle: "Your subscription ended",
  lapsedLine: "Sync is paused. Your plans are still on this device, and on the server for now. Subscribe again to carry on where you stopped.",
  loadingProducts: "Asking the App Store for prices…",
  noProducts: "The App Store returned no products.",
  retry: "Retry",
  renewal: "Renews until you cancel. You cancel in your App Store account, at any time.",
  restore: "Restore purchases",
  nothingRestored: "The App Store found no purchase to restore.",
  haveCode: "Already syncing on another device? Enter its link code",
  linkCode: "Link code",
  join: "Join this device",
  pendingTitle: "Waiting for approval",
  pendingLine: "The purchase was sent to the family organiser. Sync starts by itself once it is approved. Nothing has been charged yet.",
  found: "This Apple account already has a purchase of WebBoard Sync. Restore it instead of buying again.",
  purchaseSafe: "Your purchase is safe.",
  oneAccount: "To join another sync account with a link code, delete this one first.",
  checkAgain: "Check again",
  notApproved: "No approved purchase yet.",
  privacy: "Privacy policy",
  terms: "Terms of use",
  checking: "Checking your subscription…",
  unreadable: "Your subscription could not be read.",
  signedOutTitle: "No longer signed in",
  signedOutLine: "This device is no longer signed in to its sync account. Reset sync, then subscribe, restore or enter a link code. Your plans stay on this device.",
  reset: "Reset sync",
  addDevice: "Add a device",
  addDeviceLine: "A link code joins another device to this sync account. It is not a licence key.",
  devices: "Devices",
  manage: "Manage subscription",
  manageElsewhere: "Your subscriptions cannot be shown here. Open this address in your browser:",
  deleteAccount: "Delete sync account…",
  deleteTitle: "Delete the sync account?",
  deleteLine: "The copy on the server is erased now and your other devices stop syncing. The plans stay on each device.",
  deleteSubscription: "This does not cancel the subscription. You cancel that in your App Store account.",
  deleteConfirm: "Delete account",
  subscribed: "Subscribed. Sync is on.",
  restored: "Purchases restored. Sync is on.",
  joined: "Joined the sync account",
  deleted: "Sync account deleted",
} as const;

export const LINK_WORDS: CodeWords = { hint: "Single use. Enter it on the new device.", show: "Show link code", again: "Show a new code" };

const LICENCE_ERRORS: ReadonlyMap<string, string> = new Map([
  ["licence.first_space", "This device syncs in a space that needs no subscription, so there is nothing to buy or restore here."],
  ["licence.held_elsewhere", "This purchase belongs to another sync account. On a device that uses that account choose Add a device, then enter its link code here."],
  ["licence.server_unreachable", "The sync server did not answer, so the purchase is not applied yet. The App Store keeps it, and it is sent again when you retry or start the app."],
  ["licence.unavailable", "The App Store does not offer this at the moment."],
  ["licence.system", "The App Store reported a problem."],
  ["licence.not_allowed", "Purchases are not allowed on this device. Check the restrictions in Screen Time."],
  ["licence.network", "The App Store could not be reached. Check the connection, then try again."],
  ["licence.unverified", "The App Store sent a purchase that could not be verified, so it was not applied."],
  ["licence.platform", "Subscriptions are sold only in the App Store version of WebBoard."],
]);

export function errorSentence(code: string, message: string): string {
  const own = LICENCE_ERRORS.get(code);
  if (own === undefined) return message;
  return code === "licence.system" ? `${own} ${message}` : own;
}

export function periodText(period: StoreProduct["period"]): string | null {
  if (period === null) return null;
  return period.value === 1 ? `per ${period.unit}` : `every ${period.value} ${period.unit}s`;
}

const PLANS: ReadonlyMap<string, string> = new Map([
  ["webboard.month", "WebBoard Sync, monthly"],
  ["webboard.year", "WebBoard Sync, yearly"],
  ["suite.month", "All apps, monthly"],
  ["suite.year", "All apps, yearly"],
]);

export const planText = (plan: string): string => PLANS.get(plan) ?? plan;

export function accessText(access: ProductAccess, date: string | null): string {
  if (access.state === "grace") return date === null ? "The last payment failed; the App Store tries again." : `The last payment failed; the App Store tries again. Paid until ${date}.`;
  if (date === null) return "Active";
  return access.renews ? `Renews on ${date}` : `Ends on ${date}`;
}
