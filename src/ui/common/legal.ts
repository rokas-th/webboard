import { T } from "../../text";

export const SUBSCRIPTIONS_ADDRESS = "https://apps.apple.com/account/subscriptions";

export interface LegalUrls {
  privacy: string | null;
  terms: string | null;
}

export const LEGAL_URLS = { privacy: "https://rokass.org/en/webboard/privacy/", terms: null } as const satisfies LegalUrls;

export const LEGAL_TEXT = T.common.legal;
