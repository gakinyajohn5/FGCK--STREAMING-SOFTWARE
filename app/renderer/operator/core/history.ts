/** Undo and redo over snapshots. Changes closer together than `joinMs` (a drag, a slider) make one step. */
export class History<T> {
  private past: string[] = [];
  private future: string[] = [];
  private present: string | null = null;
  private last = -Infinity;
  constructor(private limit = 50, private joinMs = 400, private now: () => number = () => Date.now()) {}

  record(value: T): void {
    const next = JSON.stringify(value);
    if (next === this.present) return;
    const time = this.now();
    if (this.present !== null) {
      // After an undo or redo `last` is reset, so the next change always starts a new step.
      if (time - this.last >= this.joinMs) this.past.push(this.present);
      if (this.past.length > this.limit) this.past.shift();
      this.future = [];
    }
    this.present = next;
    this.last = time;
  }

  get canUndo(): boolean { return this.past.length > 0; }
  get canRedo(): boolean { return this.future.length > 0; }
  undo(): T | null { return this.move(this.past, this.future); }
  redo(): T | null { return this.move(this.future, this.past); }

  private move(from: string[], to: string[]): T | null {
    const value = from.pop();
    if (value === undefined || this.present === null) return null;
    to.push(this.present);
    this.present = value;
    this.last = -Infinity;
    return JSON.parse(value) as T;
  }
}
