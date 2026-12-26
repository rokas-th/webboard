import * as decoding from "lib0/decoding";
import * as encoding from "lib0/encoding";
import YProvider, { messageSync } from "y-partyserver/provider";
import * as syncProtocol from "y-protocols/sync";
import type * as Y from "yjs";

export type ProviderStatus = "connecting" | "connected" | "disconnected";

export interface ProviderLike {
  connect(): Promise<void>;
  disconnect(): void;
  destroy(): void;
  confirm(answered: () => void): void;
  on(e: "status", cb: (s: { status: ProviderStatus }) => void): void;
  on(e: "synced", cb: (synced: boolean) => void): void;
  on(e: "connection-close", cb: (ev: { code: number; reason: string }) => void): void;
  on(e: "custom-message", cb: (message: string) => void): void;
  readonly synced: boolean;
}

export type ProviderFactory = (host: string, doc: string, ydoc: Y.Doc, params: () => Promise<Record<string, string>>) => ProviderLike;

class ConfirmingProvider extends YProvider implements ProviderLike {
  private asked: (() => void)[] = [];

  constructor(...args: ConstructorParameters<typeof YProvider>) {
    super(...args);
    const read = this.messageHandlers[messageSync];
    this.messageHandlers[messageSync] = (encoder, decoder, provider, emitSynced, messageType) => {
      const answer = decoding.peekVarUint(decoder) === syncProtocol.messageYjsSyncStep2;
      const opening = !this.synced;
      read(encoder, decoder, provider, emitSynced, messageType);
      if (answer && !opening) this.asked.shift()?.();
    };
    this.on("connection-close", () => {
      this.asked = [];
    });
  }

  confirm(answered: () => void): void {
    if (!this.synced) throw new Error(`Nothing can be confirmed for ${this.roomname} before it is synced`);
    const { ws } = this;
    if (ws === null || ws.readyState !== WebSocket.OPEN) return;
    const encoder = encoding.createEncoder();
    encoding.writeVarUint(encoder, messageSync);
    syncProtocol.writeSyncStep1(encoder, this.doc);
    this.asked.push(answered);
    ws.send(encoding.toUint8Array(encoder));
  }
}

export const yProviderFactory: ProviderFactory = (host, doc, ydoc, params) => {
  const provider = new ConfirmingProvider(host, doc, ydoc, {
    party: "room",
    connect: false,
    params,
    disableBc: true,
    maxBackoffTime: 30_000,
    WebSocketPolyfill: WebSocket,
  });
  provider.awareness.setLocalState(null);
  return provider;
};
