import * as encoding from 'lib0/encoding';
import * as Y from 'yjs';
import { spansWithout, type Span } from './spans';

const SPLIT_BYTES = 32;
const RANGE_BYTES = 16;

export type Sent = ReturnType<typeof Y.decodeUpdate>;

export function deletesIn(deleted: Sent['ds']): Span[] {
  return [...deleted.clients].flatMap(([client, items]) => items.map((item): Span => [client, item.clock, item.len]));
}

export function insertsIn(structs: Sent['structs']): Span[] {
  return structs.filter((struct) => !(struct instanceof Y.Skip)).map((struct): Span => [struct.id.client, struct.id.clock, struct.length]);
}

function splitsBy(structs: Sent['structs']): number {
  return structs.reduce((sum, struct) => (struct instanceof Y.Item ? sum + Number(struct.origin !== null) + Number(struct.rightOrigin !== null) : sum), 0);
}

function deleteBytes(deleted: Sent['ds']): number {
  const encoder = encoding.createEncoder();
  encoding.writeVarUint(encoder, deleted.clients.size);
  deleted.clients.forEach((items, client) => {
    encoding.writeVarUint(encoder, client);
    encoding.writeVarUint(encoder, items.length);
    items.forEach(({ clock, len }) => {
      encoding.writeVarUint(encoder, clock);
      encoding.writeVarUint(encoder, len);
    });
  });
  return encoding.length(encoder);
}

export function growthOf(update: Uint8Array, { structs, ds }: Sent, held: readonly Span[] | null): number {
  const deletes = deletesIn(ds);
  const splits = splitsBy(structs) * SPLIT_BYTES;
  if (held === null) {
    return update.length + splits + deletes.length * 2 * SPLIT_BYTES;
  }
  const fresh = spansWithout(deletes, held).length;
  return update.length - deleteBytes(ds) + splits + fresh * (RANGE_BYTES + 2 * SPLIT_BYTES);
}

export function waitingGrowth({ store }: Y.Doc): number {
  const structs = store.pendingStructs === null ? [] : Y.decodeUpdateV2(store.pendingStructs.update).structs;
  const deletes = store.pendingDs === null ? [] : deletesIn(Y.decodeUpdateV2(store.pendingDs).ds);
  return (splitsBy(structs) + deletes.length * 2) * SPLIT_BYTES;
}
