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

export const APPLE_PRODUCTS: Readonly<Record<string, string>> = {
  'org.rokass.webboard.sync.month': 'webboard.month',
  'org.rokass.webboard.sync.year': 'webboard.year',
  'org.rokass.webhub.plus.month': 'webhub.month',
  'org.rokass.webhub.plus.year': 'webhub.year',
  'org.rokass.webboard.suite.month': 'suite.month',
  'org.rokass.webboard.suite.year': 'suite.year',
  'org.rokass.webhub.suite.month': 'suite.month',
  'org.rokass.webhub.suite.year': 'suite.year',
};

export const APPLE_BUNDLE_IDS: readonly string[] = ['org.rokass.webboard', 'org.rokass.webhub'];

export function grantsOf(plan: string): readonly Product[] | null {
  return Object.hasOwn(CATALOGUE, plan) ? CATALOGUE[plan] : null;
}

export function applePlanOf(productId: string): string | null {
  return Object.hasOwn(APPLE_PRODUCTS, productId) ? APPLE_PRODUCTS[productId] : null;
}
