import type { ProductAccess, StoreProduct } from "../../services/ipc";
import { T } from "../../text";
import type { CodeWords } from "./PairPane";
import { WordedError, type AppError, type Said } from "../../services/appError";
import { saidFor, saidWhole } from "../../services/errorSaid";

export const STORE_TEXT = T.sync.store;

export const LINK_WORDS: CodeWords = T.sync.code.link;

export const errorSentence = T.errors.store;

export const storeSaid = (e: AppError): Said => (e instanceof WordedError ? e.said : saidFor(errorSentence(e.code, e.message), e.message));

export const storeWhole = (e: AppError): string => saidWhole(storeSaid(e));

export const periodText = (period: StoreProduct["period"]): string | null => (period === null ? null : T.sync.period[period.unit](period.value));

const PLANS: ReadonlyMap<string, string> = new Map(Object.entries(T.sync.plan));

export const planText = (plan: string): string => PLANS.get(plan) ?? plan;

export function accessText(access: ProductAccess, date: string | null): string {
  const { active, renews, ends, grace } = T.sync.access;
  if (access.state === "grace") return grace(date);
  if (date === null) return active;
  return access.renews ? renews(date) : ends(date);
}
