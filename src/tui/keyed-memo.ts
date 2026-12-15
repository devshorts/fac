/** Keeps the last loaded value until its key changes, so a render does not repeat slow work. */
export class KeyedMemo<T> {
  private entry: { readonly key: string; readonly value: T } | undefined;

  /** Drops the value, so the next read loads. */
  forget(): void {
    this.entry = undefined;
  }

  read(key: string, load: () => T): T {
    if (this.entry?.key === key) {
      return this.entry.value;
    }

    const value = load();
    this.entry = { key, value };

    return value;
  }
}
