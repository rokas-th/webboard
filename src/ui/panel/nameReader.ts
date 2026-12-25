import type { ActionId } from "../../log/types";
import { AppError } from "../../services/appError";
import { notifyEach } from "../../services/clock";
import type { AuthorBook } from "../../sync/authors";
import { rateWait } from "../../sync/link";

export const QUIET_MS = 3_000;
export const LATEST_MS = 10_000;
export const APART_MS = 10_000;

export const OLD_SERVER = "share.old_server";

export interface NameSource {
  held(): Promise<AuthorBook | null>;
  read(): Promise<AuthorBook>;
  present(): ReadonlySet<ActionId>;
  now(): number;
}

export interface Names {
  book: AuthorBook | null;
  asked: ReadonlySet<ActionId> | null;
  heldError: AppError | null;
  error: AppError | null;
}

interface Wanted {
  first: number;
  last: number;
}

const AT_ONCE: Wanted = { first: -Infinity, last: -Infinity };

export class NameReader {
  private shown: Names = { book: null, asked: null, heldError: null, error: null };
  private readonly subscribers = new Set<() => void>();
  private wanted: Wanted | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private notBefore = -Infinity;
  private busy = true;
  private allowed = false;
  private refused = false;
  private run = 0;

  constructor(private readonly source: NameSource) {}

  names(): Names {
    return this.shown;
  }

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  start(): void {
    this.run += 1;
    this.busy = true;
    this.refused = false;
    this.notBefore = -Infinity;
    void this.open(this.run);
  }

  stop(): void {
    this.run += 1;
    this.busy = true;
    this.allowed = false;
    this.wanted = null;
    this.calm();
  }

  allow(on: boolean): void {
    this.allowed = on;
    if (on) this.wake();
    else this.calm();
  }

  wake(): void {
    this.wanted = AT_ONCE;
    this.plan();
  }

  changed(): void {
    const now = this.source.now();
    this.wanted = { first: this.wanted?.first ?? now, last: now };
    this.plan();
  }

  private show(patch: Partial<Names>): void {
    this.shown = { ...this.shown, ...patch };
    notifyEach(this.subscribers);
  }

  private calm(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
  }

  private plan(): void {
    this.calm();
    if (this.busy || !this.allowed || this.refused || this.wanted === null) return;
    const due = Math.max(Math.min(this.wanted.last + QUIET_MS, this.wanted.first + LATEST_MS), this.notBefore);
    this.timer = setTimeout(() => void this.read(this.run), Math.max(0, due - this.source.now()));
  }

  private async open(run: number): Promise<void> {
    let held: Partial<Names>;
    try {
      held = { book: (await this.source.held()) ?? this.shown.book, heldError: null };
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      held = { heldError: e };
    }
    if (run !== this.run) return;
    this.busy = false;
    this.show(held);
    this.plan();
  }

  private async read(run: number): Promise<void> {
    this.timer = null;
    this.busy = true;
    this.wanted = null;
    const asked = this.source.present();
    let read: Partial<Names>;
    try {
      read = { book: await this.source.read(), asked, heldError: null, error: null };
    } catch (e) {
      if (!(e instanceof AppError)) throw e;
      read = { error: e };
    }
    if (run !== this.run) return;
    this.busy = false;
    this.notBefore = this.source.now() + APART_MS;
    if (read.error) this.failed(read.error);
    this.show(read);
    this.plan();
  }

  private failed(e: AppError): void {
    if (e.code === OLD_SERVER) this.refused = true;
    const wait = rateWait(e.message);
    if (e.code !== "share.rate_limited" || wait === null) return;
    this.notBefore = this.source.now() + wait;
    this.wanted = AT_ONCE;
  }
}
