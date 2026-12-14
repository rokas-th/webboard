import { notifyEach } from "../services/clock";

const NONE: readonly string[] = [];

export class PaneCommands {
  private readonly locks = new Set<string>();
  private readonly shown = new Map<string, readonly string[]>();
  private readonly mounts = new Map<string, number>();
  private readonly subscribers = new Set<() => void>();

  subscribe(cb: () => void): () => void {
    this.subscribers.add(cb);
    return () => {
      this.subscribers.delete(cb);
    };
  }

  busy(lock: string): boolean {
    return this.locks.has(lock);
  }

  errors(pane: string): readonly string[] {
    return this.shown.get(pane) ?? NONE;
  }

  mount(pane: string): () => void {
    this.mounts.set(pane, (this.mounts.get(pane) ?? 0) + 1);
    return () => {
      const left = (this.mounts.get(pane) ?? 0) - 1;
      if (left > 0) {
        this.mounts.set(pane, left);
        return;
      }
      this.mounts.delete(pane);
      if (this.shown.delete(pane)) this.emit();
    };
  }

  start(pane: string, lock: string): boolean {
    if (this.locks.has(lock)) return false;
    this.locks.add(lock);
    this.shown.delete(pane);
    try {
      this.emit();
    } catch (e) {
      this.locks.delete(lock);
      throw e;
    }
    return true;
  }

  keep(pane: string, messages: readonly string[]): boolean {
    if (!this.mounts.has(pane)) return false;
    this.shown.set(pane, [...this.errors(pane), ...messages]);
    this.emit();
    return true;
  }

  settle(lock: string): void {
    if (this.locks.delete(lock)) this.emit();
  }

  private emit(): void {
    notifyEach(this.subscribers);
  }
}
