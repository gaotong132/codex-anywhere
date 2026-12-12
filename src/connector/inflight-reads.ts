// Share concurrent work only. Mutations, ordered writes and cached results have
// different lifetimes and must stay outside this helper.
export class InFlightReads<T> {
  private readonly reads = new Map<string, Promise<T>>();

  run(key: string, read: () => Promise<T>): Promise<T> {
    const active = this.reads.get(key);
    if (active) return active;
    const pending = read().finally(() => {
      if (this.reads.get(key) === pending) this.reads.delete(key);
    });
    this.reads.set(key, pending);
    return pending;
  }

  // Detach previous callers when the underlying session or file has changed.
  clear() { this.reads.clear(); }
}
