export type Span = [client: number, clock: number, length: number];

function isSpan(raw: unknown): raw is Span {
  return Array.isArray(raw) && raw.length === 3 && raw.every((part) => Number.isSafeInteger(part) && part >= 0) && raw[2] > 0;
}

export function spansFrom(raw: unknown): Span[] {
  if (!Array.isArray(raw) || !raw.every(isSpan)) {
    throw new Error('There is something else where spans belong');
  }
  return raw;
}

export function spansIn(stored: string): Span[] {
  return spansFrom(JSON.parse(stored));
}

export function foldSpans(spans: readonly Span[]): Span[] {
  return spans
    .toSorted(([clientA, clockA], [clientB, clockB]) => clientA - clientB || clockA - clockB)
    .reduce<Span[]>((folded, [client, clock, length]) => {
      const last = folded.at(-1);
      if (last !== undefined && last[0] === client && clock <= last[1] + last[2]) {
        last[2] = Math.max(last[2], clock + length - last[1]);
      } else {
        folded.push([client, clock, length]);
      }
      return folded;
    }, []);
}

export function spansWithout(spans: readonly Span[], others: readonly Span[]): Span[] {
  const taken = foldSpans(others);
  let next = 0;
  return foldSpans(spans).flatMap(([client, clock, length]) => {
    const end = clock + length;
    const left: Span[] = [];
    let from = clock;
    while (next < taken.length && (taken[next][0] < client || (taken[next][0] === client && taken[next][1] < end))) {
      const [other, start, size] = taken[next];
      const stop = start + size;
      if (other === client && stop > from) {
        if (start > from) {
          left.push([client, from, start - from]);
        }
        from = stop;
      }
      if (other === client && stop >= end) {
        break;
      }
      next += 1;
    }
    if (from < end) {
      left.push([client, from, end - from]);
    }
    return left;
  });
}
