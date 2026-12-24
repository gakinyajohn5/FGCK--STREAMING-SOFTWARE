/** Online listening (Deepgram or AssemblyAI). Returns null whenever the offline engine should be used instead. */
export type OnlineChoice = { provider: 'deepgram' | 'assembly'; key: string };
type Lang = 'auto' | 'en' | 'sw';

async function json(res: Response): Promise<Record<string, any>> {
  if (!res.ok) throw new Error(res.status === 401 || res.status === 403 ? 'the key was not accepted' : `error ${res.status}`);
  return (await res.json()) as Record<string, any>;
}

async function deepgram(wav: Buffer, lang: Lang, key: string, f: typeof fetch): Promise<unknown> {
  const q = lang === 'auto' ? 'detect_language=true' : `language=${lang}`;
  const data = await json(await f(`https://api.deepgram.com/v1/listen?model=nova-3&smart_format=true&${q}`, {
    method: 'POST', headers: { Authorization: `Token ${key}`, 'Content-Type': 'audio/wav' }, body: new Uint8Array(wav), signal: AbortSignal.timeout(6000),
  }));
  return data.results?.channels?.[0]?.alternatives?.[0]?.transcript;
}

/** AssemblyAI: upload the sentence, ask for the text, then check until it is ready. */
async function assembly(wav: Buffer, lang: Lang, key: string, f: typeof fetch): Promise<unknown> {
  const signal = AbortSignal.timeout(12000);
  const headers = { authorization: key };
  const base = 'https://api.assemblyai.com/v2';
  const up = await json(await f(`${base}/upload`, { method: 'POST', headers, body: new Uint8Array(wav), signal }));
  const job = await json(await f(`${base}/transcript`, {
    method: 'POST', signal, headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ audio_url: up.upload_url, speech_models: ['universal-2'], ...(lang === 'auto' ? { language_detection: true } : { language_code: lang }) }),
  }));
  for (;;) {
    const now = await json(await f(`${base}/transcript/${job.id}`, { headers, signal }));
    if (now.status === 'completed') return now.text ?? '';
    if (now.status === 'error') throw new Error('it could not read the sound');
    await new Promise((r) => setTimeout(r, 500));
  }
}

export function makeOnlineSpeech(choose: () => OnlineChoice | null, fetcher: typeof fetch = fetch, now: () => number = Date.now) {
  let pausedUntil = 0;
  const info = { last: null as 'online' | 'offline' | null, problem: '' };
  return {
    info,
    reset(): void { pausedUntil = 0; info.last = null; info.problem = ''; },
    async transcribe(wav: Buffer, language: Lang): Promise<string | null> {
      const c = choose();
      if (!c) return null;
      info.last = 'offline';
      if (now() < pausedUntil) return null;
      try {
        const text = await (c.provider === 'assembly' ? assembly : deepgram)(wav, language, c.key, fetcher);
        if (typeof text !== 'string') throw new Error('unexpected answer');
        info.last = 'online';
        info.problem = '';
        return text;
      } catch (error) {
        // Wait before trying again, so a lost connection does not slow every sentence.
        pausedUntil = now() + 30_000;
        info.problem = error instanceof Error ? error.message.slice(0, 80) : 'no connection';
        return null;
      }
    },
  };
}
