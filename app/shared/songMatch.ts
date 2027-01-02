/** Library search that forgives spelling mistakes. Pure, so it is tested without the app. */
export interface Matchable { title: string; author?: string; sections: { lines: string[] }[] }

const words = (s: string) => s.normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/** At most `max` letters added, dropped, changed or swapped. */
function close(a: string, b: string): boolean {
  if (a === b) return true;
  const max = a.length >= 7 ? 2 : a.length >= 4 ? 1 : 0;
  if (!max || Math.abs(a.length - b.length) > max) return false;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      row[j] = Math.min(prev[j] + 1, row[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) row[j] = Math.min(row[j], prev2[j - 2] + 1);
    }
    prev2 = prev;
    prev = row;
  }
  return prev[b.length] <= max;
}

const share = (query: string[], text: string[]) => query.filter((q) => text.some((t) => close(q, t))).length / query.length;

export function matchSongs<T extends Matchable>(songs: T[], title: string, artist = '', limit = 8): T[] {
  const q = words(title);
  if (!q.length) return [];
  const who = words(artist);
  return songs
    .map((song) => {
      const inTitle = share(q, words(song.title));
      const inWords = share(q, words(song.sections.flatMap((s) => s.lines).join(' ')));
      // Remembered words count a little less than the title. The artist only orders the results.
      const score = Math.max(inTitle, inWords * 0.9);
      return { song, score, order: score + (who.length ? share(who, words(song.author ?? '')) * 0.2 : 0) };
    })
    .filter((x) => x.score >= 0.6)
    .sort((a, b) => b.order - a.order || a.song.title.localeCompare(b.song.title))
    .slice(0, limit)
    .map((x) => x.song);
}
