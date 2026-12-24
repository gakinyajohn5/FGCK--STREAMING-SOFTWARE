/** Text helpers shared by the strategies: normalising, light stemming, stop words. */

export function fold(s: string): string {
  return s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
}

/** Lower case, no accents, no apostrophes, only letters/digits and single spaces. */
export function normalize(s: string): string {
  return fold(s)
    .replace(/[’'`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const STOP_WORDS = `a an and are as at be but by for from had has have he her him his i if in is it its me my not of on or
our she so than that the their them then there these they this those to us was we were what when which who whom will with ye you
your thou thee thy thine unto shall hath hast doth do did am been being would could should may might also all any can more no
nor only own same some such too very just into out up about over again here how each few both other off while where why
na ya wa la kwa ni katika kwamba hata ili bali lakini au kama pia huyu huyo hao yake wake wao yao ndiyo si kuwa`
  .split(/\s+/);
export const STOP = new Set(STOP_WORDS);

/** Very light stemming so "loved", "loveth" and "loves" meet. */
export function stem(w: string): string {
  if (w.length > 5 && w.endsWith('eth')) return w.slice(0, -3);
  if (w.length > 5 && w.endsWith('ing')) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith('ed')) return w.slice(0, -2);
  if (w.length > 4 && w.endsWith('es')) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) return w.slice(0, -1);
  return w;
}

/** All words of a text, normalised and stemmed (stop words kept). */
export function wordsOf(s: string): string[] {
  const n = normalize(s);
  return n ? n.split(' ').map(stem) : [];
}

export function isContent(stemmed: string): boolean {
  return stemmed.length > 1 && !STOP.has(stemmed) && !/^\d+$/.test(stemmed);
}

/** Edit distance (a swap of two neighbours counts as one mistake). Names are short, so a full table is fine. */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const d: number[][] = [];
  for (let i = 0; i <= a.length; i++) {
    d[i] = [i];
    for (let j = 1; j <= b.length; j++) {
      if (i === 0) {
        d[i][j] = j;
        continue;
      }
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2][j - 2] + 1);
      d[i][j] = v;
    }
  }
  return d[a.length][b.length];
}

/** Rough spelling-by-ear key: "Philemon" and "Filemon" meet, so do "Yohana" and "Johana". */
export function phon(s: string): string {
  return s
    .replace(/ph/g, 'f')
    .replace(/ck/g, 'k')
    .replace(/th/g, 't')
    .replace(/[cq]/g, 'k')
    .replace(/y/g, 'j')
    .replace(/z/g, 's')
    .replace(/(.)\1+/g, '$1');
}
