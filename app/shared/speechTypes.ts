/** Types for the speech service that listens for Bible references (main process <-> operator). */
import type { ScriptureRef } from '../../state/verseParser';

export type SpeechLanguage = 'auto' | 'en' | 'sw';
export type SpeechState = 'off' | 'not-installed' | 'no-microphone' | 'loading' | 'listening' | 'testing' | 'paused-cpu' | 'error';
export type SpeechMissing = 'engine' | 'model' | 'both';

export type SpeechControl =
  | { action: 'online'; provider?: 'off' | 'deepgram' | 'assembly'; keyFor?: 'deepgram' | 'assembly'; key?: string }
  | { action: 'status' | 'start' | 'stop' | 'test' | 'importModel' | 'openFolder' }
  | { action: 'setLanguage'; language: SpeechLanguage }
  | { action: 'setModel'; model: string }
  | { action: 'accept' | 'dismiss'; id: string };

export interface SpeechModelInfo {
  id: string;
  label: string;
  sizeBytes: number;
  where: 'user' | 'bundled';
  ok: boolean;
}

export type SpeechVerdict = 'good' | 'borderline' | 'too-slow' | 'failed';
export interface SpeechTestResult {
  ok: boolean;
  realTimeFactor: number;
  inferenceMs: number;
  audioMs: number;
  cpuPercent: number;
  verdict: SpeechVerdict;
  message: string;
  threads: number;
  cores: number;
  model: string;
}

export interface SpeechStatus {
  state: SpeechState;
  /** 0-1 loudness while listening. */
  level: number;
  language: SpeechLanguage;
  model: string | null;
  models: SpeechModelInfo[];
  missing: SpeechMissing | null;
  modelFolder: string;
  message: string;
  code: string | null;
  test: SpeechTestResult | null;
  pendingCount: number;
  online?: { provider: 'off' | 'deepgram' | 'assembly'; has: { deepgram: boolean; assembly: boolean }; last: 'online' | 'offline' | null; problem: string };
}

/** One suggestion button: a Bible reference that was heard. Nothing goes live by itself. */
export interface SpeechSuggestion {
  id: string;
  ref: ScriptureRef;
  label: string;
  heard: string;
  confidence: number;
  chapterOnly: boolean;
  expiresAt: number;
}
export type SpeechSuggestionMessage = { type: 'upsert'; suggestion: SpeechSuggestion } | { type: 'remove'; id: string }
  /** The full text of one utterance, for the verse detector and the "Last heard" line. Sent to the operator window only; never saved by the service. */
  | { type: 'heard'; text: string; ms: number; tookMs: number };

export interface SpeechControlResult {
  status: SpeechStatus;
  test?: SpeechTestResult;
  ref?: ScriptureRef;
  imported?: string[];
}
