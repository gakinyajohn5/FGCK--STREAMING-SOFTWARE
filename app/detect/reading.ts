/**
 * Reading mode: after "let's turn to Romans 8" the detector is locked to that chapter and follows voice commands:
 * next / next verse / previous verse / go back / next chapter / previous chapter / chapter N / verse N / chapter N verse M,
 * and in Kiswahili: inayofuata, iliyotangulia, mlango/sura N, mstari N, ... "stop reading" / "acha kusoma" ends it.
 * Commands count only when they are (nearly) the whole sentence, so "next week we will..." does nothing.
 */
import { chapterCount, verseCount } from './bible';
import { parseNumberAt } from './numbers';
import { tokenize } from './direct';
import type { BibleIndex, ReadingState } from './types';

export type Command =
  | { kind: 'stop' }
  | { kind: 'verse'; delta: number }
  | { kind: 'chapter'; delta: number }
  | { kind: 'goto'; chapter?: number; verse?: number };

const LEADING = new Set(['okay', 'ok', 'alright', 'all', 'right', 'so', 'and', 'now', 'then', 'please', 'sawa', 'basi', 'sasa', 'tafadhali', 'lets', 'let', 'us']);
const TRAILING = new Set(['please', 'pastor', 'sawa', 'tafadhali', 'basi', 'sasa', 'now', 'again']);

const SIMPLE: Array<[RegExp, Command]> = [
  [/^(stop|end|cancel|exit) reading$/, { kind: 'stop' }],
  [/^(acha|komesha|maliza) kusoma$/, { kind: 'stop' }],
  [/^(next|next verse|go next|go to (the )?next verse|go forward|forward|next one)$/, { kind: 'verse', delta: 1 }],
  [/^(previous|previous verse|last verse|go back|back|go back one|go back one verse|back one verse|previous one)$/, { kind: 'verse', delta: -1 }],
  [/^(next chapter|go to (the )?next chapter|go forward one chapter)$/, { kind: 'chapter', delta: 1 }],
  [/^(previous chapter|last chapter|go back (one )?chapter|back one chapter|go to (the )?previous chapter)$/, { kind: 'chapter', delta: -1 }],
  [/^(inayofuata|mstari unaofuata|mstari ufuatao|unaofuata|ufuatao|endelea|mstari unaofuata)$/, { kind: 'verse', delta: 1 }],
  [/^(iliyotangulia|mstari uliotangulia|uliotangulia|rudi nyuma|rudi|mstari wa nyuma)$/, { kind: 'verse', delta: -1 }],
  [/^(sura|mlango) (inayofuata|ifuatayo|unaofuata|ufuatao)$/, { kind: 'chapter', delta: 1 }],
  [/^(sura|mlango) (iliyotangulia|uliotangulia)$/, { kind: 'chapter', delta: -1 }],
];

/** "chapter 5", "verse 3", "chapter 5 verse 3", "go to verse 3", "mlango wa 5 mstari wa 3". */
function parseGoto(words: string[]): Command | null {
  let k = 0;
  while (['go', 'to', 'turn', 'read', 'twende', 'nenda'].includes(words[k] ?? '')) k++;
  let chapter: number | undefined;
  let verse: number | undefined;
  const skipFill = (): void => {
    while (['wa', 'ya', 'number', 'no'].includes(words[k] ?? '')) k++;
  };
  if (['chapter', 'mlango', 'sura'].includes(words[k] ?? '')) {
    k++;
    skipFill();
    const n = parseNumberAt(words, k);
    if (!n) return null;
    chapter = n.value;
    k += n.len;
  }
  if (['verse', 'mstari', 'aya'].includes(words[k] ?? '')) {
    k++;
    skipFill();
    const n = parseNumberAt(words, k);
    if (!n) return null;
    verse = n.value;
    k += n.len;
  }
  if (k !== words.length || (chapter === undefined && verse === undefined)) return null;
  return { kind: 'goto', chapter, verse };
}

export function parseCommand(sentence: string): Command | null {
  let words = tokenize(sentence).filter((t) => /^[a-z0-9]+$/.test(t));
  while (words.length > 1 && LEADING.has(words[0])) words = words.slice(1);
  while (words.length > 1 && TRAILING.has(words[words.length - 1])) words = words.slice(0, -1);
  if (words.length === 0 || words.length > 8) return null;
  const joined = words.join(' ');
  for (const [re, cmd] of SIMPLE) if (re.test(joined)) return cmd;
  return parseGoto(words);
}

/** Where a command leads, or null when it leads nowhere (edge of the book, unknown chapter or verse). */
export function applyCommand(cmd: Command, from: ReadingState, bible: BibleIndex): ReadingState | null {
  const { book } = from;
  if (cmd.kind === 'verse') {
    let { chapter, verse } = from;
    verse += cmd.delta;
    if (verse > verseCount(bible, book, chapter)) {
      if (chapter + 1 > chapterCount(bible, book)) return null;
      chapter += 1;
      verse = 1;
    } else if (verse < 1) {
      if (chapter - 1 < 1) return null;
      chapter -= 1;
      verse = verseCount(bible, book, chapter);
    }
    return verseCount(bible, book, chapter) >= verse ? { book, chapter, verse } : null;
  }
  if (cmd.kind === 'chapter') {
    const chapter = from.chapter + cmd.delta;
    if (chapter < 1 || chapter > chapterCount(bible, book)) return null;
    return { book, chapter, verse: 1 };
  }
  if (cmd.kind === 'goto') {
    const chapter = cmd.chapter ?? from.chapter;
    if (chapter < 1 || chapter > chapterCount(bible, book)) return null;
    const verse = cmd.verse ?? 1;
    if (verse < 1 || verse > verseCount(bible, book, chapter)) return null;
    return { book, chapter, verse };
  }
  return null;
}
