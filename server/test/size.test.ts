import { describe, expect, it } from 'vitest';
import * as Y from 'yjs';
import { deletesIn, growthOf, waitingGrowth } from '../src/size';

function random(seed: number): (below: number) => number {
  let state = seed;
  return (below) => {
    state = (Math.imul(state, 1_103_515_245) + 12_345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

function size(doc: Y.Doc): number {
  return Y.encodeStateAsUpdate(doc).length + waitingGrowth(doc);
}

function edit(doc: Y.Doc, pick: (below: number) => number): void {
  const note = doc.getText('note');
  const at = pick(note.length + 1);
  switch (pick(4)) {
    case 0:
      note.insert(at, 'x'.repeat(1 + pick(40)));
      return;
    case 1:
      note.insert(at, '\u{1F600}');
      return;
    case 2:
      note.delete(at, Math.min(1 + pick(3), note.length - at));
      return;
    default:
      doc.getMap('actions').set(`k${pick(30)}`, { lbl: 'y'.repeat(pick(60)) });
  }
}

describe('growthOf', () => {
  it.each([1, 2, 3, 4, 5])('is never below what a live update adds, seed %i', (seed) => {
    const pick = random(seed);
    const mine = new Y.Doc();
    const room = new Y.Doc();
    const short: number[] = [];
    mine.on('update', (update: Uint8Array) => {
      const most = size(room) + growthOf(update, Y.decodeUpdate(update), null);
      Y.applyUpdate(room, update);
      if (size(room) > most) {
        short.push(size(room) - most);
      }
    });
    Array.from({ length: 600 }, () => edit(mine, pick));
    expect(size(room)).toBeGreaterThan(1_000);
    expect(short).toEqual([]);
  });

  it.each([1, 2, 3, 4, 5])('is never below what a sync step 2 adds, and leaves out the deletes already held, seed %i', (seed) => {
    const pick = random(seed);
    const mine = new Y.Doc();
    const room = new Y.Doc();
    Array.from({ length: 30 }, () => {
      Array.from({ length: 20 }, () => edit(mine, pick));
      const update = Y.encodeStateAsUpdate(mine, Y.encodeStateVector(room));
      const most = size(room) + growthOf(update, Y.decodeUpdate(update), deletesIn(Y.snapshot(room).ds));
      Y.applyUpdate(room, update);
      expect(size(room)).toBeLessThanOrEqual(most);
    });
    const again = Y.encodeStateAsUpdate(mine, Y.encodeStateVector(room));
    expect(again.length).toBeGreaterThan(20);
    expect(growthOf(again, Y.decodeUpdate(again), deletesIn(Y.snapshot(room).ds))).toBeLessThan(5);
  });

  it('counts the splits that many small insertions into one text make', () => {
    const mine = new Y.Doc();
    mine.getText('note').insert(0, 'x'.repeat(5_000));
    const room = new Y.Doc();
    Y.applyUpdate(room, Y.encodeStateAsUpdate(mine));
    const before = size(room);
    const held = Y.encodeStateVector(mine);
    mine.transact(() => Array.from({ length: 1_200 }, (_, i) => mine.getText('note').insert(i * 3 + 1, 'y')));
    const update = Y.encodeStateAsUpdate(mine, held);
    Y.applyUpdate(room, update);
    expect(size(room)).toBeGreaterThan(before + update.length * 1.2);
    expect(size(room)).toBeLessThanOrEqual(before + growthOf(update, Y.decodeUpdate(update), null));
  });

  it('counts the splits of an update that still waits for what comes before it', () => {
    const mine = new Y.Doc();
    const updates: Uint8Array[] = [];
    mine.on('update', (update: Uint8Array) => updates.push(update));
    mine.getText('note').insert(0, 'x'.repeat(3_000));
    mine.transact(() => Array.from({ length: 900 }, (_, i) => mine.getText('note').insert(i * 3 + 1, 'y')));
    const [first, second] = updates;
    const room = new Y.Doc();
    Y.applyUpdate(room, second);
    const waiting = size(room);
    Y.applyUpdate(room, first);
    expect(size(room)).toBeLessThanOrEqual(waiting + growthOf(first, Y.decodeUpdate(first), null));
  });
});
