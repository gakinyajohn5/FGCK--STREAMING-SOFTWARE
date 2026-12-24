/**
 * Song text helpers (pure). The studio never writes lyrics: it only tidies and splits text the operator
 * pasted, imported from a web page or loaded from a file. The result is text in the library editor format:
 * sections separated by a blank line, the first line of each section is its name.
 */

export interface SongSection {
  name: string;
  lines: string[];
}

const LABEL =
  /^\s*[[(]?\s*(verse|chorus|refrain|bridge|pre[\s-]?chorus|intro|outro|tag|ending|kiitikio|ubeti|daraja)\b\s*(\d{0,2})\s*[\])]?\s*:?\s*$/i;
const CHORD = /^[A-G][#b]?(?:m|maj|min|sus|dim|aug|add)?\d{0,2}(?:\/[A-G][#b]?)?$/;

function normaliseLabel(word: string, num: string): string {
  const w = word.toLowerCase().replace(/[\s-]+/g, '');
  const names: Record<string, string> = {
    verse: 'Verse', chorus: 'Chorus', refrain: 'Chorus', bridge: 'Bridge', prechorus: 'Pre-chorus', intro: 'Intro', outro: 'Outro',
    tag: 'Tag', ending: 'Outro', kiitikio: 'Chorus', ubeti: 'Verse', daraja: 'Bridge',
  };
  const base = names[w] ?? word;
  return num ? `${base} ${num}` : base;
}

export function isChordLine(line: string): boolean {
  const tokens = line.trim().split(/\s+/).filter(Boolean);
  return tokens.length > 0 && line.length <= 60 && tokens.every((t) => CHORD.test(t.replace(/[()]/g, '')));
}

/** Reads text in the editor format (or loosely labelled text) into sections. Blank lines separate sections. */
export function parseSections(text: string): SongSection[] {
  const blocks = text.replace(/\r\n?/g, '\n').split(/\n\s*\n/).map((b) => b.split('\n').map((l) => l.trim()).filter((l) => l && !isChordLine(l)));
  const out: SongSection[] = [];
  let pendingName: string | null = null;
  for (const lines of blocks) {
    if (lines.length === 0) continue;
    const m = LABEL.exec(lines[0]);
    if (m) {
      const name = normaliseLabel(m[1], m[2]);
      const rest = lines.slice(1);
      if (rest.length === 0) pendingName = name;
      else out.push({ name, lines: rest });
      continue;
    }
    out.push({ name: pendingName ?? '', lines });
    pendingName = null;
  }
  // Name the sections that came without a label: a block that is written twice is a Chorus, others are Verses.
  const seen = new Map<string, number>();
  for (const s of out) {
    const k = s.lines.join('\n').toLowerCase();
    seen.set(k, (seen.get(k) ?? 0) + 1);
  }
  let v = 0;
  let c = 0;
  for (const s of out) {
    if (s.name) continue;
    if ((seen.get(s.lines.join('\n').toLowerCase()) ?? 0) > 1) s.name = c++ === 0 ? 'Chorus' : `Chorus ${c}`;
    else s.name = `Verse ${++v}`;
  }
  // Same unlabelled chorus written again: keep it (the operator may want it where it is sung).
  return out;
}

export function formatSections(sections: SongSection[]): string {
  return sections.map((s) => `${s.name}\n${s.lines.join('\n')}`).join('\n\n');
}

/** Tidy and split by rules only (no AI). */
export function tidySong(raw: string): string {
  return formatSections(parseSections(raw));
}

/** What the library will make from the text: slides of at most `perSlide` lines (the app uses 4). */
export function previewSlides(text: string, perSlide = 4): Array<{ section: string; lines: string[] }> {
  const out: Array<{ section: string; lines: string[] }> = [];
  for (const s of parseSections(text)) {
    for (let i = 0; i < s.lines.length; i += perSlide) out.push({ section: s.name, lines: s.lines.slice(i, i + perSlide) });
  }
  return out;
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', rsquo: '\u2019', lsquo: '\u2018', ldquo: '\u201c', rdquo: '\u201d', hellip: '\u2026' };

/** Plain text of a web page (for URL import). */
export function htmlToText(html: string): string {
  return html
    .replace(/<(script|style|noscript|nav|header|footer|svg|form)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|pre)>/gi, '\n\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const code = e[1].toLowerCase() === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return Number.isFinite(code) && code > 0 && code < 0x10ffff ? String.fromCodePoint(code) : ' ';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    })
    .replace(/[ \t\f\v]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}
