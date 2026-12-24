import type { SpeechControl, SpeechLanguage } from '../../shared/speechTypes';

const LANGS: readonly SpeechLanguage[] = ['auto', 'en', 'sw'];

/** Checks a message from the operator window. Returns null when it is not a valid speech command. */
export function parseSpeechControl(raw: unknown): SpeechControl | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const r = raw as Record<string, unknown>;
  switch (r.action) {
    case 'status':
    case 'start':
    case 'stop':
    case 'test':
    case 'importModel':
    case 'openFolder':
      return { action: r.action };
    case 'setLanguage':
      return typeof r.language === 'string' && (LANGS as readonly string[]).includes(r.language) ? { action: 'setLanguage', language: r.language as SpeechLanguage } : null;
    case 'setModel':
      return typeof r.model === 'string' && /^[\w.\-]{1,100}\.bin$/.test(r.model) ? { action: 'setModel', model: r.model } : null;
    case 'accept':
    case 'dismiss':
      return typeof r.id === 'string' && /^[\w\-]{1,60}$/.test(r.id) ? { action: r.action, id: r.id } : null;
    default:
      return null;
  }
}
