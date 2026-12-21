import { PRODUCTS, type Product } from './catalogue';

export const ALLOWANCE_MS = 86_400_000;

export const PROVIDERS = ['apple', 'paddle', 'manual'] as const;
export const SOURCE_STATES = ['active', 'grace', 'lapsed', 'revoked'] as const;

export type Provider = (typeof PROVIDERS)[number];
export type SourceState = (typeof SOURCE_STATES)[number];

export interface Source {
  provider: Provider;
  plan: string;
  grants: readonly Product[];
  state: SourceState;
  until: number;
  renews: boolean;
}

export interface Holding {
  state: 'active' | 'grace' | 'ending';
  until: number;
  renews: boolean;
  via: Provider;
}

export type Entitlement = Partial<Record<Product, Holding>>;

function counts(source: Source): boolean {
  return source.state === 'active' || source.state === 'grace';
}

export function heldThrough(holding: Holding): number {
  return holding.until + ALLOWANCE_MS;
}

export function entitlement(sources: readonly Source[], now: number): Entitlement {
  return Object.fromEntries(
    PRODUCTS.flatMap((product) => {
      const best = sources
        .filter((source) => counts(source) && source.grants.includes(product))
        .reduce<Source | null>((latest, source) => (latest === null || source.until > latest.until ? source : latest), null);
      if (best === null || now > best.until + ALLOWANCE_MS) {
        return [];
      }
      const renews = best.state === 'active' && best.renews;
      const state = best.state === 'grace' ? 'grace' : renews ? 'active' : 'ending';
      return [[product, { state, until: best.until, renews, via: best.provider } satisfies Holding]];
    }),
  );
}
