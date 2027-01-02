import { HELP } from './helpGuide';
/** Fixed prompt templates. The renderer names a task; only these templates reach a provider. */
import type { AiTask } from './types';

export interface Prompt {
  system: string;
  user: string;
  maxTokens: number;
}

const LANG_NAME = { en: 'English', sw: 'Kiswahili (Kenyan Swahili)' } as const;

export function buildPrompt(task: AiTask): Prompt {
  switch (task.task) {
    case 'test':
      return { system: 'You are a connection test.', user: 'Reply with the single word OK.', maxTokens: 20 };
    case 'lyrics':
      return {
        system:
          'You tidy song text that a church operator has supplied. Rules: never add, invent, continue or complete any lyrics; ' +
          'keep the wording exactly except for obvious typing or line-break mistakes; remove chords, page numbers, adverts and website junk; ' +
          'split the text into labelled sections (Verse 1, Verse 2, Chorus, Bridge, ...) separated by one blank line, with the label alone on the first line of each section. ' +
          'If a section is repeated, write it only where it first appears unless it is a Chorus that is written out each time. ' +
          'Reply with the song text only, no comments, no code fences.',
        user: task.text,
        maxTokens: 3000,
      };
    case 'help':
      return {
        system:
          'You are Clara, the helper inside NodeFinity Church Studio, a church projection and streaming app. Answer in the language of the question (English or Kiswahili), ' +
          'in at most 6 short plain sentences. Use only the notes below for how this app works; if they do not cover it, say you are not sure. You cannot press anything yourself.\n' +
          HELP.map((h) => `- ${h.answer}`).join('\n'),
        user: task.text,
        maxTokens: 700,
      };
    case 'songtitles':
      return {
        system: 'Suggest up to 5 real Christian or gospel songs matching the title, words or artist given, fixing spelling. Reply only with lines "Title | Artist". Leave the artist empty if unsure. Never write lyrics.',
        user: task.text,
        maxTokens: 200,
      };
    case 'translate': {
      const what = task.content === 'song' ? 'song lyrics' : 'a Bible verse or short text';
      return {
        system:
          `You translate ${what} from ${LANG_NAME[task.from]} to ${LANG_NAME[task.to]} for a church in Kenya. ` +
          'Keep the same lines and the same section labels (a label is a line such as "Verse 1" or "Chorus": keep it as it is). ' +
          'Use natural wording a congregation can sing or read aloud. Do not add comments. ' +
          (task.content === 'verse' ? 'This is a helper translation, not an official Bible translation. ' : '') +
          'Reply with the translation only, no code fences.',
        user: task.text,
        maxTokens: 3000,
      };
    }
    case 'sermon':
      return {
        system:
          'You help a church operator make sermon note cards from a speech transcript (English and/or Kiswahili, often mixed). ' +
          'Find the preacher\'s main points and sub-points, including points that were not announced with a number. ' +
          'Write each point as a short statement (at most 12 words) in the language the preacher used. ' +
          'List any Bible references the preacher mentioned for that point (for example "John 3:16"). ' +
          'Do not invent points that were not said. If there is nothing, return an empty list. ' +
          'Reply with JSON only, exactly: {"points":[{"text":"...","sub":false,"verses":["John 3:16"]}]}',
        user: task.text,
        maxTokens: 1200,
      };
  }
}

export interface AiPoint {
  text: string;
  sub: boolean;
  verses: string[];
}

/** Reads the sermon answer. Tolerates code fences and extra words around the JSON; never throws. */
export function parseSermonJson(raw: string): AiPoint[] {
  const start = raw.indexOf('{');
  const end = raw.lastIndexOf('}');
  if (start < 0 || end <= start) return [];
  let data: unknown;
  try {
    data = JSON.parse(raw.slice(start, end + 1));
  } catch {
    return [];
  }
  const list = typeof data === 'object' && data !== null && Array.isArray((data as { points?: unknown }).points) ? (data as { points: unknown[] }).points : [];
  const out: AiPoint[] = [];
  for (const item of list.slice(0, 30)) {
    if (typeof item !== 'object' || item === null) continue;
    const r = item as Record<string, unknown>;
    const text = typeof r.text === 'string' ? r.text.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
    if (!text) continue;
    const verses = Array.isArray(r.verses)
      ? r.verses.filter((v): v is string => typeof v === 'string').map((v) => v.trim().slice(0, 40)).filter(Boolean).slice(0, 6)
      : [];
    out.push({ text, sub: r.sub === true, verses });
  }
  return out;
}
