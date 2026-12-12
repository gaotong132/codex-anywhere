type Message = Record<string, any>;
type Pending = {
  resolve: (value: any) => void;
  reject: (error: Error) => void;
  timer: NodeJS.Timeout;
};

// One outbound ID space for the lifetime of the adapter, including runtime restarts.
// Inbound approval requests can use the same numbers and are dispatched separately.
export class AppServerRpc {
  private sequence = 0;
  private readonly requests = new Map<number, Pending>();
  private readonly active = new Set<Promise<unknown>>();

  constructor(private readonly write: (message: Message) => void) {}

  get pending(): ReadonlyMap<number, Pending> { return this.requests; }

  notify(method: string, params: Message, includeId: boolean) {
    this.write({ jsonrpc: '2.0', ...(includeId ? { id: ++this.sequence } : {}), method, params });
  }

  async request<T>(method: string, params: Message, timeoutMs: number): Promise<T> {
    const id = ++this.sequence;
    const result = new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.take(id)?.reject(new Error(`Codex RPC timeout: ${method}`));
      }, timeoutMs);
      timer.unref();
      this.requests.set(id, { resolve, reject, timer });
    });
    this.active.add(result);
    try {
      this.write({ jsonrpc: '2.0', id, method, params });
    } catch (error) {
      this.take(id)?.reject(error instanceof Error ? error : new Error(String(error)));
    }
    try { return await result; }
    finally { this.active.delete(result); }
  }

  handleResponse(message: Message) {
    if (message.method != null || (!Object.hasOwn(message, 'result') && !Object.hasOwn(message, 'error'))) return;
    const pending = this.take(message.id);
    if (!pending) return;
    if (message.error) pending.reject(new Error(message.error.message || JSON.stringify(message.error)));
    else pending.resolve(Object.hasOwn(message, 'result') ? message.result : message);
  }

  async drain() { await Promise.allSettled([...this.active]); }

  rejectAll(error: Error) {
    for (const id of this.requests.keys()) this.take(id)?.reject(error);
  }

  private take(id: number) {
    const pending = this.requests.get(id);
    if (pending) {
      this.requests.delete(id);
      clearTimeout(pending.timer);
    }
    return pending;
  }
}
