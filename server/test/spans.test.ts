import { expect, it } from 'vitest';
import { foldSpans, spansIn, spansWithout, type Span } from '../src/spans';

it('joins spans of one client that touch or overlap', () => {
  expect(foldSpans([[7, 0, 3], [7, 3, 2]])).toEqual([[7, 0, 5]]);
  expect(foldSpans([[7, 0, 5], [7, 3, 4]])).toEqual([[7, 0, 7]]);
  expect(foldSpans([[7, 0, 9], [7, 2, 1], [7, 9, 1]])).toEqual([[7, 0, 10]]);
  expect(foldSpans([[7, 4, 2], [7, 4, 2]])).toEqual([[7, 4, 2]]);
});

it('sorts spans by client and clock and keeps what does not touch', () => {
  expect(foldSpans([[9, 5, 1], [10, 0, 1], [9, 0, 2], [7, 8, 1], [9, 3, 2]])).toEqual([
    [7, 8, 1],
    [9, 0, 2],
    [9, 3, 3],
    [10, 0, 1],
  ]);
  expect(foldSpans([[7, 0, 3], [8, 3, 2]])).toEqual([[7, 0, 3], [8, 3, 2]]);
  expect(foldSpans([])).toEqual([]);
});

it('leaves the spans it was given as they were', () => {
  const given: Span[] = [[7, 3, 2], [7, 0, 3]];
  foldSpans(given);
  expect(given).toEqual([[7, 3, 2], [7, 0, 3]]);
});

it('takes spans out of others and keeps the rest of each', () => {
  expect(spansWithout([[7, 0, 10]], [[7, 2, 1], [7, 5, 2]])).toEqual([[7, 0, 2], [7, 3, 2], [7, 7, 3]]);
  expect(spansWithout([[7, 4, 4], [7, 20, 4]], [[7, 0, 5], [7, 7, 15]])).toEqual([[7, 5, 2], [7, 22, 2]]);
  expect(spansWithout([[7, 0, 3], [8, 0, 3], [9, 0, 3]], [[6, 0, 9], [8, 0, 3]])).toEqual([[7, 0, 3], [9, 0, 3]]);
  expect(spansWithout([[9, 0, 1], [7, 0, 1]], [])).toEqual([[7, 0, 1], [9, 0, 1]]);
  expect(spansWithout([], [[7, 0, 1]])).toEqual([]);
});

it('takes many spans out of many others', () => {
  const wide = Array.from({ length: 100_000 }, (_, index): Span => [7, 4 * index, 3]);
  const middle = Array.from({ length: 100_000 }, (_, index): Span => [7, 4 * index + 1, 1]);
  const left = spansWithout(wide, middle);
  expect(left).toHaveLength(200_000);
  expect(left.slice(-2)).toEqual([[7, 399_996, 1], [7, 399_998, 1]]);
});

it('reads stored spans and refuses anything else', () => {
  expect(spansIn('[]')).toEqual([]);
  expect(spansIn('[[4294967295,12,5]]')).toEqual([[4_294_967_295, 12, 5]]);
  ['{}', 'null', '[1]', '[[1,2]]', '[[1,2,"3"]]', '[[1,-2,3]]', '[[1,2,0]]', '[[1,2,1.5]]'].forEach((stored) =>
    expect(() => spansIn(stored), stored).toThrow('There is something else where spans belong'),
  );
  expect(() => spansIn('[[1,2')).toThrow(SyntaxError);
});
