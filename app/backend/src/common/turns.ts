/** Lets work with the same key through one at a time, in the order it came. In memory: the API runs as one process. */
export class Turns<K> {
  private readonly lines = new Map<K, Promise<void>>();

  /** Resolves when it is this caller's turn, with what ends it (calling that again does nothing). */
  async enter(key: K): Promise<() => void> {
    const ahead = this.lines.get(key);
    let leave!: () => void;
    const mine = new Promise<void>((resolve) => (leave = resolve));
    const line = ahead ? ahead.then(() => mine) : mine;
    this.lines.set(key, line);
    void line.then(() => {
      if (this.lines.get(key) === line) this.lines.delete(key);
    });
    await ahead;
    return leave;
  }

  async run<T>(key: K, work: () => Promise<T>): Promise<T> {
    const leave = await this.enter(key);
    try {
      return await work();
    } finally {
      leave();
    }
  }
}
