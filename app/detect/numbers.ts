/** Number words (English and Kiswahili) and digits, read from a list of lower-case tokens. */

export interface Num {
  value: number;
  /** How many tokens were used. */
  len: number;
  /** true when written as digits ("16"), false for words ("sixteen", "kumi na sita"). */
  digits: boolean;
}

const EN_UNITS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9 };
const EN_TEENS: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
};
const EN_TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fourty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };

const SW_UNITS: Record<string, number> = { moja: 1, mbili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9 };
const SW_TENS: Record<string, number> = {
  kumi: 10, ishirini: 20, thelathini: 30, arobaini: 40, hamsini: 50, sitini: 60, sabini: 70, themanini: 80, tisini: 90,
};

export const isNumberWord = (t: string): boolean =>
  t in EN_UNITS || t in EN_TEENS || t in EN_TENS || t in SW_UNITS || t in SW_TENS || t === 'hundred' || t === 'mia' || t === 'kwanza' || t === 'pili';

function enTail(tokens: string[], i: number): { value: number; len: number } | null {
  const t = tokens[i];
  if (t === undefined) return null;
  if (t in EN_TENS) {
    const u = tokens[i + 1];
    if (u !== undefined && u in EN_UNITS) return { value: EN_TENS[t] + EN_UNITS[u], len: 2 };
    return { value: EN_TENS[t], len: 1 };
  }
  if (t in EN_TEENS) return { value: EN_TEENS[t], len: 1 };
  if (t in EN_UNITS) return { value: EN_UNITS[t], len: 1 };
  return null;
}

function swTail(tokens: string[], i: number): { value: number; len: number } | null {
  const t = tokens[i];
  if (t === undefined) return null;
  if (t in SW_TENS) {
    if (tokens[i + 1] === 'na' && tokens[i + 2] !== undefined && tokens[i + 2] in SW_UNITS) {
      return { value: SW_TENS[t] + SW_UNITS[tokens[i + 2]], len: 3 };
    }
    return { value: SW_TENS[t], len: 1 };
  }
  if (t in SW_UNITS) return { value: SW_UNITS[t], len: 1 };
  return null;
}

/**
 * Reads one number at tokens[i]. Digits ("16"), English words ("sixteen", "twenty three", "one hundred and nineteen"),
 * Kiswahili words ("kumi na sita", "mia moja na kumi na tisa").
 * A unit followed by a teen or a ten stays two numbers ("three sixteen" is 3 and 16, as in "John three sixteen").
 */
export function parseNumberAt(tokens: string[], i: number): Num | null {
  const t = tokens[i];
  if (t === undefined) return null;
  if (/^\d{1,3}$/.test(t)) return { value: Number(t), len: 1, digits: true };
  // English hundreds: "a hundred", "one hundred (and) nineteen"
  if ((t in EN_UNITS || t === 'a') && tokens[i + 1] === 'hundred') {
    let j = i + 2;
    let value = (t === 'a' ? 1 : EN_UNITS[t]) * 100;
    if (tokens[j] === 'and') j++;
    const tail = enTail(tokens, j);
    if (tail) {
      value += tail.value;
      j += tail.len;
    } else if (tokens[i + 2] === 'and') {
      j = i + 2; // "one hundred and" with nothing after: leave "and" alone
    }
    return { value, len: j - i, digits: false };
  }
  // Kiswahili hundreds: "mia moja", "mia mbili na tano", "mia moja na kumi na tisa"
  if (t === 'mia' && tokens[i + 1] !== undefined && tokens[i + 1] in SW_UNITS) {
    let value = SW_UNITS[tokens[i + 1]] * 100;
    let j = i + 2;
    if (tokens[j] === 'na') {
      const tail = swTail(tokens, j + 1);
      if (tail) {
        value += tail.value;
        j += 1 + tail.len;
      }
    }
    return { value, len: j - i, digits: false };
  }
  if (t in EN_TENS || t in EN_TEENS || t in EN_UNITS) {
    const tail = enTail(tokens, i);
    return tail ? { ...tail, digits: false } : null;
  }
  if (t in SW_TENS || t in SW_UNITS) {
    const tail = swTail(tokens, i);
    return tail ? { ...tail, digits: false } : null;
  }
  if (t === 'kwanza') return { value: 1, len: 1, digits: false };
  if (t === 'pili') return { value: 2, len: 1, digits: false };
  return null;
}
