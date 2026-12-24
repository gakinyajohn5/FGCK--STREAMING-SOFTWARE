/**
 * Spoken numbers, English and Kiswahili, as a speech engine writes them ("sixteen", "kumi na sita", "16").
 * Chapters go up to 150 and verses up to 176, so only 1..999 is understood.
 */

/** Plain lookup tables without Object.prototype keys ("constructor" must not be a number). */
function mk(o: Record<string, number>): Record<string, number> {
  return Object.assign(Object.create(null) as Record<string, number>, o);
}

const EN_UNITS: Record<string, number> = mk({
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9,
});
const EN_TEENS: Record<string, number> = mk({
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  tenth: 10, eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17, eighteenth: 18, nineteenth: 19,
});
const EN_TENS: Record<string, number> = mk({
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
  twentieth: 20, thirtieth: 30, fortieth: 40, fiftieth: 50, sixtieth: 60, seventieth: 70, eightieth: 80, ninetieth: 90,
});

const SW_UNITS: Record<string, number> = mk({ moja: 1, mbili: 2, tatu: 3, nne: 4, tano: 5, sita: 6, saba: 7, nane: 8, tisa: 9, kwanza: 1, pili: 2 });
const SW_TENS: Record<string, number> = mk({ kumi: 10, ishirini: 20, thelathini: 30, arobaini: 40, hamsini: 50, sitini: 60, sabini: 70, themanini: 80, tisini: 90 });

export interface NumberHit {
  value: number;
  /** index of the first token after the number */
  end: number;
}

export interface NumberOptions {
  /** "one nineteen" = 119, "one oh five" = 105 (how people read Psalm 119). */
  hundredStyle?: boolean;
}

const DIGITS = /^(\d{1,3})(?:st|nd|rd|th)?$/;

/** True when the token can start a number in either language. */
export function isNumberWord(tok: string | undefined): boolean {
  if (!tok) return false;
  return (
    DIGITS.test(tok) ||
    tok in EN_UNITS || tok in EN_TEENS || tok in EN_TENS || tok === 'hundred' ||
    tok in SW_UNITS || tok in SW_TENS || tok === 'mia'
  );
}

function parseEn(t: string[], pos: number, opts: NumberOptions): NumberHit | null {
  let i = pos;
  let value = 0;
  // "one nineteen" / "one oh five" / "one fifty" (Psalms and Psalm 119 only, switched on by the caller)
  if (opts.hundredStyle && t[i] === 'one') {
    const nx = t[i + 1];
    if ((nx === 'oh' || nx === 'o' || nx === 'zero') && t[i + 2] in EN_UNITS) return { value: 100 + EN_UNITS[t[i + 2]], end: i + 3 };
    if (nx in EN_TEENS) return { value: 100 + EN_TEENS[nx], end: i + 2 };
    if (nx in EN_TENS) {
      const un = t[i + 2];
      if (un in EN_UNITS && !(un in EN_TEENS)) return { value: 100 + EN_TENS[nx] + EN_UNITS[un], end: i + 3 };
      return { value: 100 + EN_TENS[nx], end: i + 2 };
    }
  }
  // hundreds: "one hundred", "two hundred and five", "a hundred"
  if ((t[i] in EN_UNITS || t[i] === 'a') && t[i + 1] === 'hundred') {
    value = (t[i] === 'a' ? 1 : EN_UNITS[t[i]]) * 100;
    i += 2;
    if (t[i] === 'and' && (t[i + 1] in EN_UNITS || t[i + 1] in EN_TEENS || t[i + 1] in EN_TENS)) i++;
  } else if (t[i] === 'hundred') {
    value = 100;
    i += 1;
    if (t[i] === 'and' && (t[i + 1] in EN_UNITS || t[i + 1] in EN_TEENS || t[i + 1] in EN_TENS)) i++;
  }
  const rest = t[i];
  if (rest in EN_TEENS) {
    value += EN_TEENS[rest];
    i++;
  } else if (rest in EN_TENS) {
    value += EN_TENS[rest];
    i++;
    if (t[i] in EN_UNITS) {
      value += EN_UNITS[t[i]];
      i++;
    }
  } else if (rest in EN_UNITS) {
    value += EN_UNITS[rest];
    i++;
  }
  return i > pos && value > 0 ? { value, end: i } : null;
}

function parseSw(t: string[], pos: number): NumberHit | null {
  let i = pos;
  let value = 0;
  const numAhead = (k: number): boolean => t[k] in SW_UNITS || t[k] in SW_TENS;
  if (t[i] === 'mia') {
    value = 100;
    i++;
    if (t[i] in SW_UNITS) {
      value = SW_UNITS[t[i]] * 100;
      i++;
    }
    if (t[i] === 'na' && numAhead(i + 1)) i++;
  }
  if (t[i] in SW_TENS) {
    value += SW_TENS[t[i]];
    i++;
    if (t[i] === 'na' && t[i + 1] in SW_UNITS) {
      value += SW_UNITS[t[i + 1]];
      i += 2;
    }
  } else if (t[i] in SW_UNITS) {
    value += SW_UNITS[t[i]];
    i++;
  }
  return i > pos && value > 0 ? { value, end: i } : null;
}

/** Reads a number starting at `pos` (digits or words, English or Kiswahili). Returns null when there is none. */
export function parseNumber(t: string[], pos: number, opts: NumberOptions = {}): NumberHit | null {
  const tok = t[pos];
  if (tok === undefined) return null;
  const d = DIGITS.exec(tok);
  if (d) return { value: Number(d[1]), end: pos + 1 };
  if (tok in SW_UNITS || tok in SW_TENS || tok === 'mia') return parseSw(t, pos);
  return parseEn(t, pos, opts);
}
