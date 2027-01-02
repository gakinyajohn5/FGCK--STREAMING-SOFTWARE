/** Messages between the studio window and the main process for team roles. */
export type TeamLookup = { kind: 'search'; text: string } | { kind: 'addSong'; title: string; artist: string; text: string } | { kind: 'split'; on: boolean } | { kind: 'slides'; action: { type: 'song'; id: string } | { type: 'verse'; book: string; chapter: number; from: number; to: number } };

export type TeamControl =
  | { action: 'view' | 'askAll' }
  | { action: 'pause'; on: boolean }
  | { action: 'approve' | 'reject' | 'undo'; item: string }
  | { action: 'newPin'; role: 'words' | 'graphics' }
  | { action: 'disconnect'; helper: string }
  | { action: 'lock' | 'direct' | 'navDirect'; helper: string; on: boolean };

export interface TeamView {
  address: string | null;
  pins: { words: string; graphics: string };
  paused: boolean;
  helpers: { id: string; name: string; role: string; locked: boolean; direct: boolean; navDirect: boolean; online: boolean }[];
  items: { id: string; name: string; summary: string; lines: string[]; status: string; canUndo: boolean }[];
}

export interface TeamBridge {
  control(c: TeamControl): Promise<TeamView>;
  onLookup(answer: (q: TeamLookup) => Promise<unknown>): void;
}
