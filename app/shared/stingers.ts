/** Stingers: a transparent WebM that plays over the outputs while the scene changes underneath it. */
export const STINGER_CH = {
  list: 'stinger:list',
  import: 'stinger:import',
  update: 'stinger:update',
  remove: 'stinger:remove',
  cue: 'stinger:cue',
} as const;

export interface Stinger {
  id: string;
  name: string;
  /** When the scene changes, in milliseconds from the start. */
  cutMs: number;
  /** 0 to 100. */
  volume: number;
}
export interface StingerItem extends Stinger {
  url: string;
  missing: boolean;
}
export type StingerCue = { url: string; volume: number } | null;

export interface StingerApi {
  list(): Promise<StingerItem[]>;
  import(): Promise<{ items: StingerItem[]; error?: 'type' | 'size' | 'copy' }>;
  update(id: string, change: Partial<Stinger>): Promise<StingerItem[]>;
  remove(id: string): Promise<StingerItem[]>;
  cue(cue: StingerCue): void;
}

export interface RunnerDeps {
  /** The stinger to use now, or null when stingers are off. */
  current(): StingerItem | null | 'broken';
  /** Length in ms if the file can be played, otherwise null. */
  probe(url: string): Promise<number | null>;
  cue(cue: StingerCue): void;
  /** Changes the scene with a plain cut. */
  cut(change: () => void): void;
  wait(ms: number, then: () => void): () => void;
}

/**
 * One stinger at a time. Presses made before the change moment join the waiting change (the newest of each
 * kind wins), so fast pressing never stacks stingers. Any failure ends in a normal cut.
 */
export class StingerRunner {
  private waiting = new Map<string, () => void>();
  private stopWait: (() => void) | null = null;
  private generation = 0;
  private busy = false;

  constructor(private readonly d: RunnerDeps) {}

  run(kind: string, change: () => void): void {
    const s = this.busy ? null : this.d.current();
    if (!this.busy && s === null) return change(); // stingers off: behave as before
    this.waiting.set(kind, change);
    if (this.busy) return;
    if (s === null || s === 'broken' || s.missing) return this.flush();
    this.busy = true;
    const gen = ++this.generation;
    void this.d
      .probe(s.url)
      .catch(() => null)
      .then((length) => {
        if (gen !== this.generation) return;
        if (length === null) return this.flush();
        this.d.cue({ url: s.url, volume: s.volume });
        this.stopWait = this.d.wait(length > 0 ? Math.min(s.cutMs, length) : s.cutMs, () => this.flush());
      });
  }

  /** Makes the waiting change now. The animation, if any, keeps playing. */
  flush(): void {
    const changes = [...this.waiting.values()];
    this.reset();
    for (const change of changes) this.d.cut(change);
  }

  /** Forgets the waiting change and takes the animation off the screen. */
  cancel(): void {
    this.reset();
    this.d.cue(null);
  }

  private reset(): void {
    this.generation++;
    this.stopWait?.();
    this.stopWait = null;
    this.waiting.clear();
    this.busy = false;
  }
}
