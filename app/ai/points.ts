/**
 * Sermon point detector WITHOUT AI (pure). Finds spoken markers such as "point number one",
 * "my first point", "the first thing", "firstly", Kiswahili "jambo la kwanza", "hoja ya pili",
 * and returns the point with the marker removed and the sentence cleaned.
 * It is rule based, so it can be wrong: every result becomes a card the operator can dismiss.
 */

export interface DetectedPoint {
  kind: 'point' | 'sub';
  /** 1.. when the speaker said a number, null for "the last point" and sub-points. */
  n: number | null;
  last: boolean;
  /** The cleaned point. Empty when the speaker named the marker and the words come in the next sentence. */
  text: string;
  needsNext: boolean;
  lang: 'en' | 'sw';
}

const EN_ORD: Record<string, number> = { first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10 };
const EN_CARD: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };
const SW_ORD: Record<string, number> = { kwanza: 1, pili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9, kumi: 10 };
const SW_CARD: Record<string, number> = { moja: 1, mbili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9, kumi: 10 };

const EN_NOUN = 'point|thing|lesson|reason|principle|truth|key|step|rule|sign|takeaway|secret';
const EN_NOUN_NUM = 'point|reason|lesson|step|principle|truth';
const SW_NOUN = 'jambo|hoja|funzo|somo|sababu|kitu|nukta|pointi|point|hatua|fundisho';

const n = (s: string): string => s.toLowerCase();
const ords = Object.keys(EN_ORD).join('|');
const cards = Object.keys(EN_CARD).join('|');

const RX = {
  enOrdNoun: new RegExp(`\\b(?:my|the|our|your|a)?\\s*(${ords}|last|final)\\s+(?:${EN_NOUN})\\b`, 'i'),
  enNounNum: new RegExp(`\\b(?:${EN_NOUN_NUM})\\s+(?:number\\s+|no\\.?\\s*|#\\s*)?(${cards}|\\d{1,2})\\b(?!\\s+of\\b)`, 'i'),
  enAdverb: /\b(firstly|secondly|thirdly|fourthly|fifthly)\b/i,
  enNumberColon: new RegExp(`^\\W*(?:and\\s+)?number\\s+(${cards}|\\d{1,2})\\b(?=\\s*[:,\\-\\u2013])`, 'i'),
  enSub: /\bsub[\s-]?(?:point|heading)\b(?:\s+(?:number\s+)?([a-e]|one|two|three|four|five|\d))?\b/i,
  swOrdNoun: new RegExp(`\\b(?:${SW_NOUN})\\s+(?:la|ya|cha|wa|za)\\s+(${Object.keys(SW_ORD).join('|')}|mwisho)\\b`, 'i'),
  swNounNum: new RegExp(`\\b(?:${SW_NOUN})\\s+namba\\s+(${Object.keys(SW_CARD).join('|')}|\\d{1,2})\\b`, 'i'),
  swLead: new RegExp(`^\\W*(?:na\\s+)?(${Object.keys(SW_ORD).join('|')})(?=\\s*[:,])`, 'i'),
};

const LEAD_INS = [
  /^i want you to (?:see|know|understand|notice|remember)\b/i,
  /^i want to (?:say|share|tell you)\b/i,
  /^we (?:see|learn|need to see|must see)\b/i,
  /^(?:tonight|today|this morning|this evening|here|now|also|then)\b/i,
  /^(?:is|was|being|to be|are|that|which is|is that|is to|is this|is about)\b/i,
  /^(?:ni kwamba|ni hili|ni|kwamba|ndio|ndiyo|ni :)\b/i,
];
const POINTERS = /^(?:this|this one|the following|as follows|simple|hili|ifuatayo)$/i;

function clean(raw: string): string {
  let s = raw.trim();
  for (let i = 0; i < 6; i++) {
    const before = s;
    s = s.replace(/^[\s,:;.\-\u2013\u2014]+/, '');
    for (const re of LEAD_INS) s = s.replace(re, '');
    s = s.replace(/^[\s,:;.\-\u2013\u2014]+/, '');
    if (s === before) break;
  }
  s = s.replace(/[\s.!?\u2026]+$/, '').replace(/\b(?:amen|okay|ok|sawa|amina)$/i, '').replace(/[\s,;:]+$/, '').trim();
  if (POINTERS.test(s)) return '';
  if (s.length > 140) s = `${s.slice(0, 137).replace(/\s+\S*$/, '')}\u2026`;
  return s ? s[0].toUpperCase() + s.slice(1) : '';
}

/** Cleans a sentence that carries the words of a point announced just before (used across sentences). */
export const cleanPointText = clean;

function num(table: Record<string, number>, word: string): number | null {
  const w = n(word);
  if (w in table) return table[w];
  const d = parseInt(w, 10);
  return Number.isFinite(d) && d > 0 && d <= 20 ? d : null;
}

export function detectPoint(sentence: string): DetectedPoint | null {
  const s = sentence.trim();
  if (s.length < 3 || s.length > 600) return null;
  const finish = (m: RegExpExecArray, number: number | null, last: boolean, lang: 'en' | 'sw', kind: 'point' | 'sub' = 'point'): DetectedPoint | null => {
    if (m.index > 40) return null; // a marker deep inside a long sentence is probably ordinary speech
    const text = clean(s.slice(m.index + m[0].length));
    return { kind, n: number, last, text, needsNext: text === '', lang };
  };
  let m: RegExpExecArray | null;
  if ((m = RX.enSub.exec(s))) {
    const r = finish(m, null, false, 'en', 'sub');
    if (r && m[1]) r.n = num({ a: 1, b: 2, c: 3, d: 4, e: 5, ...EN_CARD }, m[1]);
    return r;
  }
  if ((m = RX.swOrdNoun.exec(s))) {
    const w = n(m[1]);
    return finish(m, w === 'mwisho' ? null : SW_ORD[w], w === 'mwisho', 'sw');
  }
  if ((m = RX.swNounNum.exec(s))) return finish(m, num(SW_CARD, m[1]), false, 'sw');
  if ((m = RX.enOrdNoun.exec(s))) {
    const w = n(m[1]);
    const last = w === 'last' || w === 'final';
    return finish(m, last ? null : EN_ORD[w], last, 'en');
  }
  if ((m = RX.enNounNum.exec(s))) return finish(m, num(EN_CARD, m[1]), false, 'en');
  if ((m = RX.enAdverb.exec(s))) return finish(m, { firstly: 1, secondly: 2, thirdly: 3, fourthly: 4, fifthly: 5 }[n(m[1])] ?? null, false, 'en');
  if ((m = RX.enNumberColon.exec(s))) return finish(m, num(EN_CARD, m[1]), false, 'en');
  if ((m = RX.swLead.exec(s))) return finish(m, SW_ORD[n(m[1])], false, 'sw');
  return null;
}

/** Splits speech text into sentences (also on line breaks). */
export function sentences(text: string): string[] {
  return text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?\u2026])\s+|\n+/)
    .map((x) => x.trim())
    .filter(Boolean);
}

/** All points announced in a piece of text. A marker with no words takes the next sentence. */
export function detectPoints(text: string): DetectedPoint[] {
  const list = sentences(text);
  const out: DetectedPoint[] = [];
  for (let i = 0; i < list.length; i++) {
    const p = detectPoint(list[i]);
    if (!p) continue;
    if (p.needsNext && i + 1 < list.length && !detectPoint(list[i + 1])) {
      const next = clean(list[i + 1]);
      if (next) {
        out.push({ ...p, text: next, needsNext: false });
        i += 1;
        continue;
      }
    }
    out.push(p);
  }
  return out;
}
