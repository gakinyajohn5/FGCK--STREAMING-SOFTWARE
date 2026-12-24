const translation = () => (document.getElementById('bibleVersion') as HTMLSelectElement | null)?.value || undefined;

/** Loads one verse from the offline Bible and puts it on the screens, like "Show now". */
async function putVerse(book: string, chapter: number, verse: number): Promise<boolean> {
  const slides = await bible.refToSlides(makeRef(book as BookId, chapter, verse, null), {
    translationId: translation(),
    bilingual: (document.getElementById('bilingual') as HTMLInputElement | null)?.checked ?? false,
  });
  if (!slides.length) return false;
  const found = ctx.studio.slides.findIndex((_, i) => slides.every((n, k) => {
    const have = ctx.studio.slides[i + k];
    return have?.ref === n.ref && have?.lines.join() === n.lines.join();
  }));
  const index = found >= 0 ? found : ctx.studio.slides.length;
  if (found < 0) api.send({ type: 'studio:dispatch', event: { type: 'APP_ADD_SLIDES', title: slides[0].section, slides } });
  sendStudio({ type: 'SELECT_PREVIEW', index });
  sendStudio({ type: 'TAKE_LIVE', index });
  sendStudio({ type: 'BLANK_TEXT', target: 'both', value: false });
  return true;
}

/** The verse after the one on screen. Goes on into the next chapter, but not the next book. */
async function putNextVerse(): Promise<boolean> {
  const label = (ctx.studio.slides[ctx.studio.liveIndex]?.ref ?? '').replace(/\s*\([^)]*\)\s*$/, '');
  const ref = /\d+:\d+/.test(label) ? parseCitation(label)?.ref : undefined;
  if (!ref || ref.verseStart === null) return false;
  const next = (ref.verseEnd ?? ref.verseStart) + 1;
  if (await putVerse(ref.bookId, ref.chapter, next)) return true;
  return ref.chapter < (CHAPTER_COUNT[ref.bookId] ?? 0) && putVerse(ref.bookId, ref.chapter + 1, 1);
}

const report = (job: Promise<boolean>, problem: string) => {
  void job.then((ok) => { if (!ok) note(problem); }).catch((err) => { console.error(err); note(problem); });
};

/** The one place docks use to control the app. */
import { parseCitation, makeRef, type BookId } from '../../../../../state/verseParser';
import { CHAPTER_COUNT } from '../../../../voice/books';
import { api, ctx, note, recordingBusy, sendStudio } from '../../core/ctx';
import { bible } from '../library';
import { commandScene, commandSource } from '../scenes';

export const commands = {
  switchScene: (sceneId: string) => commandScene(sceneId),
  setSourceVisible: (sourceId: string, visible: boolean) => commandSource(sourceId, { visible }),
  setSourceMuted: (sourceId: string, muted: boolean) => commandSource(sourceId, { muted }),
  showVerse: (book: string, chapter: number, verse: number) => report(putVerse(book, chapter, verse), 'A rule could not load that Bible verse.'),
  nextVerse: () => report(putNextVerse(), 'A rule found no next verse. Put a Bible verse on screen first.'),
  hideWords: () => sendStudio({ type: 'BLANK_TEXT', target: 'both', value: true }),
  showWords: () => sendStudio({ type: 'BLANK_TEXT', target: 'both', value: false }),
  startRecording: () => { if (!recordingBusy()) api.send({ type: 'recording:start' }); },
  stopRecording: () => { if (recordingBusy()) api.send({ type: 'recording:stop' }); },
  /** Milliseconds since recording went live, or null when not recording. */
  recordingMs: (): number | null => {
    const since = ctx.runner.recording.liveSince;
    return since === null ? null : Date.now() - since;
  },
};
