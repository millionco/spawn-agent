type QueueState<T> =
  | { kind: "open"; values: T[]; waiters: Array<(result: IteratorResult<T>) => void> }
  | { kind: "ended"; values: T[] }
  | { kind: "errored"; error: unknown };

export class AsyncQueue<T> implements AsyncIterable<T> {
  #state: QueueState<T> = { kind: "open", values: [], waiters: [] };

  push(value: T): void {
    if (this.#state.kind !== "open") return;
    const waiter = this.#state.waiters.shift();
    if (waiter) {
      waiter({ value, done: false });
      return;
    }
    this.#state.values.push(value);
  }

  end(): void {
    if (this.#state.kind !== "open") return;
    const { values, waiters } = this.#state;
    this.#state = { kind: "ended", values };
    for (const waiter of waiters) {
      waiter({ value: undefined, done: true });
    }
  }

  fail(error: unknown): void {
    if (this.#state.kind !== "open") return;
    const { waiters } = this.#state;
    this.#state = { kind: "errored", error };
    for (const waiter of waiters) {
      Promise.reject(error).catch(() => {});
      waiter({ value: undefined, done: true });
    }
    if (waiters.length === 0) {
      Promise.reject(error).catch(() => {});
    }
  }

  next(): Promise<IteratorResult<T>> {
    if (this.#state.kind === "errored") {
      return Promise.reject(this.#state.error);
    }
    if (this.#state.values.length > 0) {
      const value = this.#state.values.shift() as T;
      return Promise.resolve({ value, done: false });
    }
    if (this.#state.kind === "ended") {
      return Promise.resolve({ value: undefined, done: true });
    }
    return new Promise<IteratorResult<T>>((resolve) => {
      if (this.#state.kind !== "open") {
        resolve({ value: undefined, done: true });
        return;
      }
      this.#state.waiters.push(resolve);
    });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => this.next(),
      return: async () => {
        if (this.#state.kind === "open") this.end();
        return { value: undefined, done: true };
      },
    };
  }
}
