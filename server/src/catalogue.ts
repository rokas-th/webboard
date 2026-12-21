export const PRODUCTS = ['webboard', 'webhub', 'websync'] as const;

export type Product = (typeof PRODUCTS)[number];

export const CATALOGUE: Readonly<Record<string, readonly Product[]>> = {
  'webboard.month': ['webboard'],
  'webboard.year': ['webboard'],
  'webhub.month': ['webhub'],
  'webhub.year': ['webhub'],
  'websync.month': ['websync'],
  'websync.year': ['websync'],
  'suite.month': PRODUCTS,
  'suite.year': PRODUCTS,
};

export function grantsOf(plan: string): readonly Product[] | null {
  return Object.hasOwn(CATALOGUE, plan) ? CATALOGUE[plan] : null;
}
