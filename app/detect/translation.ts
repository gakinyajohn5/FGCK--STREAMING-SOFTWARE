/** Voice switch of the translation: "read in NIV", "use the ESV", "soma kwa Union Version". */
import { tokenize } from './direct';
import type { TranslationInfo } from './types';

const START = /^(?:(?:okay|ok|now|please|sasa|basi)\s+)*(?:read\s+(?:in|from|with)|switch\s+to|change\s+to|use|soma\s+(?:kwa|katika)|tumia|badilisha\s+(?:kuwa|iwe))\s+(?:the\s+)?(.+)$/;

const squash = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The translation id that was asked for, or null (not a request, or not a translation the app has). */
export function parseTranslationRequest(sentence: string, known: TranslationInfo[]): string | null {
  const words = tokenize(sentence).filter((t) => /^[a-z0-9]+$/.test(t));
  if (words.length < 2 || words.length > 9) return null;
  const m = START.exec(words.join(' '));
  if (!m) return null;
  const asked = squash(m[1]);
  if (!asked) return null;
  for (const t of known) {
    const names = [t.id, t.name, ...(t.aliases ?? [])].map(squash).filter(Boolean);
    if (names.includes(asked)) return t.id;
  }
  return null;
}
