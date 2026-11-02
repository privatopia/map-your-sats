/**
 * The workspace snapshot a heavy projection reads. While no shown view needs the projection,
 * it keeps the last shown snapshot of the same workspace instead of deriving again on every
 * edit, and catches up once when shown again. Pass-through on every call while shown.
 */
export class ShownSnapshot<T extends { id: string } | undefined> {
  private last: T | undefined;
  pass(value: T, shown: boolean): T {
    if (shown || !this.last || this.last.id !== value?.id) this.last = value;
    return this.last as T;
  }
}
