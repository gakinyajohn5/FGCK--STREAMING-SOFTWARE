/** Run: node app/ai/run-tests.mjs  (from the project folder). No Electron, no network, no real keys. */
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildRequest, validateBaseUrl } from './client';
import { listRequest, mergeDetected, parseModelList, sizeScore, sortModels } from './models';
import { SermonNotes, buildSrt } from './notes';
import { detectPoint, detectPoints } from './points';
import { buildPrompt, parseSermonJson } from './prompts';
import { redact } from './redact';
import { createAiService, parseTask } from './service';
import { htmlToText, parseSections, previewSlides, tidySong } from './songText';
import { BUSY_MESSAGE, PROVIDER_IDS, type ProviderId } from './types';
import { AiKeyVault, type VaultIO } from './vault';

const KEY = 'sk-test-SECRETKEY1234567890abcdef';

// ------------------------------------------------------------------ point detector (no AI)
const POSITIVE: Array<[string, number | null, string, 'point' | 'sub']> = [
  ['Point number one, Jesus walked on water.', 1, 'Jesus walked on water', 'point'],
  ['My first point is that God is faithful.', 1, 'God is faithful', 'point'],
  ['The first thing is prayer.', 1, 'Prayer', 'point'],
  ['Point two: we must forgive one another.', 2, 'We must forgive one another', 'point'],
  ['My second point today is humility.', 2, 'Humility', 'point'],
  ['Firstly, we need to repent.', 1, 'We need to repent', 'point'],
  ['Secondly, trust in the Lord.', 2, 'Trust in the Lord', 'point'],
  ['The third reason is that Jesus is coming back.', 3, 'Jesus is coming back', 'point'],
  ['Reason number four: love never fails.', 4, 'Love never fails', 'point'],
  ['Lesson number 5 is patience.', 5, 'Patience', 'point'],
  ['Step one, believe.', 1, 'Believe', 'point'],
  ['Now, the second thing I want you to see is faith.', 2, 'Faith', 'point'],
  ['Sub point A: the cost of discipleship', 1, 'The cost of discipleship', 'sub'],
  ['Jambo la kwanza ni kwamba Mungu ni mwaminifu.', 1, 'Mungu ni mwaminifu', 'point'],
  ['Jambo la pili, tunapaswa kusamehe.', 2, 'Tunapaswa kusamehe', 'point'],
  ['Hoja ya tatu ni upendo.', 3, 'Upendo', 'point'],
  ['Funzo la nne: subira.', 4, 'Subira', 'point'],
  ['Jambo namba moja ni maombi.', 1, 'Maombi', 'point'],
  ['Pointi namba mbili, imani.', 2, 'Imani', 'point'],
  ['Sababu ya kwanza ni kwamba Yesu anatupenda.', 1, 'Yesu anatupenda', 'point'],
  ['Kwanza, tunahitaji kutubu.', 1, 'Tunahitaji kutubu', 'point'],
  ['Pili, tuamini Bwana.', 2, 'Tuamini Bwana', 'point'],
  ['Somo la tano ni kuomba.', 5, 'Kuomba', 'point'],
  ['Hatua ya kwanza ni kutubu.', 1, 'Kutubu', 'point'],
  ['Nukta ya sita: shukrani.', 6, 'Shukrani', 'point'],
  ['Jambo la saba ni kwamba tusiogope.', 7, 'Tusiogope', 'point'],
  ['Our third key is obedience.', 3, 'Obedience', 'point'],
];
test('point detector: announced points (English and Kiswahili)', () => {
  assert.ok(POSITIVE.length >= 25);
  for (const [phrase, n, text, kind] of POSITIVE) {
    const p = detectPoint(phrase);
    assert.ok(p, `no point found in: ${phrase}`);
    assert.equal(p!.kind, kind, phrase);
    assert.equal(p!.n, n, `${phrase} -> number`);
    assert.equal(p!.text, text, `${phrase} -> text`);
    assert.equal(p!.needsNext, false, phrase);
  }
});
test('point detector: "last point" and marker with the words in the next sentence', () => {
  const last = detectPoint('And my last point is trust.');
  assert.deepEqual([last?.last, last?.n, last?.text], [true, null, 'Trust']);
  const sw = detectPoint('Jambo la mwisho ni kwamba tumaini lipo.');
  assert.deepEqual([sw?.last, sw?.lang, sw?.text], [true, 'sw', 'Tumaini lipo']);
  const wait = detectPoint('Point number three.');
  assert.deepEqual([wait?.n, wait?.needsNext, wait?.text], [3, true, '']);
  const pointer = detectPoint('My second point is this.');
  assert.equal(pointer?.needsNext, true);
  const both = detectPoints('Point number three. God never sleeps.');
  assert.equal(both.length, 1);
  assert.deepEqual([both[0].n, both[0].text], [3, 'God never sleeps']);
});
test('point detector: ordinary speech is not a point', () => {
  for (const s of [
    'Hello everyone, welcome to church.',
    'I went to the market this morning.',
    'Tumefurahi kuwa hapa leo.',
    'Please turn to John chapter three.',
    'The first time I came here I was a child.',
    'At this point one of them left.',
    'Mungu ni mwema.',
    'We have a point of order.',
  ]) assert.equal(detectPoint(s), null, s);
});

// ------------------------------------------------------------------ sermon notes model
test('notes: cards from final text only, pending marker, numbering, order shown, dismiss', () => {
  let clock = 1_000_000;
  const notes = new SermonNotes(() => clock);
  assert.equal(notes.feed('point number one jesus walked', false).length, 0);
  const a = notes.feed('Point number one, Jesus walked on water.', true);
  assert.equal(a.length, 1);
  clock += 5000;
  assert.equal(notes.feed('And the second thing.', true).length, 0); // waits for the words
  clock += 3000;
  const b = notes.feed('Faith keeps us from sinking', true);
  assert.deepEqual([b[0].n, b[0].text], [2, 'Faith keeps us from sinking']);
  assert.equal(notes.feed('Point number one, Jesus walked on water.', true).length, 0); // same card again
  clock += 60_000;
  assert.equal(notes.feed('Keep your eyes on Jesus', true).length, 0); // pending expired / not announced
  notes.markShown(b[0].id);
  notes.markShown(a[0].id);
  assert.deepEqual(notes.shown().map((c) => c.id), [b[0].id, a[0].id]);
  assert.match(notes.exportText('Sermon', new Date('2026-12-20T10:00:00Z')), /^Sermon\n2026-12-20\n\n2\. Faith keeps us from sinking\n1\. Jesus walked on water\n$/);
  notes.dismiss(a[0].id);
  assert.equal(notes.shown().length, 1);
  const slides = notes.exportSlides();
  assert.equal(slides.length, 1);
  assert.ok(slides[0].lines.every((l) => l.length <= 400));
});
test('notes: AI points merge with rule points and add verses', () => {
  const notes = new SermonNotes(() => 5);
  notes.feed('My first point is that God is faithful.', true);
  const fresh = notes.addAi([
    { text: 'God is faithful', sub: false, verses: ['Lam 3:23'] },
    { text: 'He answers prayer', sub: false, verses: [] },
    { text: 'Even in the storm', sub: true, verses: ['Mark 4:39'] },
  ]);
  assert.equal(fresh.length, 2);
  assert.deepEqual(notes.all()[0].verses, ['Lam 3:23']);
  assert.equal(fresh[0].n, 2);
});
test('SRT for the captions', () => {
  const srt = buildSrt([{ at: 4000, text: 'Hello church' }, { at: 9000, text: 'Today we study the word of God together with great joy and thanks' }], 0);
  const blocks = srt.trim().split('\n\n');
  assert.equal(blocks.length, 2);
  assert.match(blocks[0], /^1\n00:00:02,500 --> 00:00:04,000\nHello church$/);
  assert.match(blocks[1], /^2\n00:00:0[4-9],\d{3} --> 00:00:09,000\n/);
});
test('sermon JSON from the AI is read safely', () => {
  const pts = parseSermonJson('Here you go:\n```json\n{"points":[{"text":"Faith  moves mountains","sub":false,"verses":["Matt 17:20"]},{"text":""},{"nope":1}]}\n```');
  assert.deepEqual(pts, [{ text: 'Faith moves mountains', sub: false, verses: ['Matt 17:20'] }]);
  assert.deepEqual(parseSermonJson('not json'), []);
});

// ------------------------------------------------------------------ song text
test('song text: label, chord and chorus handling', () => {
  const raw = 'Verse 1\nAmazing grace\nG C G\nhow sweet\n\n[Chorus]\nPraise Him\nPraise Him\n\nVerse 2:\nline a\nline b';
  assert.equal(tidySong(raw), 'Verse 1\nAmazing grace\nhow sweet\n\nChorus\nPraise Him\nPraise Him\n\nVerse 2\nline a\nline b');
  const unlabelled = 'one\ntwo\n\nsing\nsong\n\nthree\nfour\n\nsing\nsong';
  assert.deepEqual(parseSections(unlabelled).map((s) => s.name), ['Verse 1', 'Chorus', 'Verse 2', 'Chorus 2']);
  assert.equal(previewSlides('Verse 1\na\nb\nc\nd\ne', 4).length, 2);
  assert.equal(htmlToText('<style>x{}</style><p>Hello &amp; <b>welcome</b></p><p>Line<br>two</p>'), 'Hello & welcome\n\nLine\ntwo');
});

// ------------------------------------------------------------------ test harness
const KEYS: Record<ProviderId, string> = {
  gemini: 'AIzaSyGEMINIKEY1234567890abcdefgh',
  groq: 'gsk_GROQSECRETKEY1234567890abcdef',
  openrouter: 'sk-or-v1-OPENROUTERSECRET1234567890',
  custom: 'custom-SECRET-key-1234567890',
};
const SECRET_BITS = ['GEMINIKEY', 'GROQSECRET', 'OPENROUTERSECRET', 'custom-SECRET'];

function memoryVault(canEncrypt = true): { vault: AiKeyVault; disk: { data: Uint8Array | null } } {
  const disk: { data: Uint8Array | null } = { data: null };
  const io: VaultIO = {
    canEncrypt: () => canEncrypt,
    encrypt: (p) => Buffer.from(Buffer.from(p, 'utf8').reverse().toString('base64')), // not readable as the key
    decrypt: (d) => Buffer.from(Buffer.from(d).toString(), 'base64').reverse().toString('utf8'),
    read: () => disk.data,
    write: (d) => ((disk.data = d), true),
    remove: () => (disk.data = null),
  };
  return { vault: new AiKeyVault(io), disk };
}
const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
const providerOf = (url: string): ProviderId | null =>
  url.includes('generativelanguage') ? 'gemini' : url.includes('groq.com') ? 'groq' : url.includes('openrouter.ai') ? 'openrouter' : url.includes('custom.example') || url.includes('localhost') ? 'custom' : null;
const modelOf = (url: string, init?: RequestInit): string => {
  const g = /models\/([^:/]+):generateContent/.exec(url);
  if (g) return decodeURIComponent(g[1]);
  try {
    return (JSON.parse(String(init?.body)) as { model?: string }).model ?? '';
  } catch {
    return '';
  }
};
const okBody = (url: string, text = 'OK'): unknown =>
  providerOf(url) === 'gemini' ? { candidates: [{ content: { parts: [{ text }] } }] } : { choices: [{ message: { content: text } }] };

interface Call { url: string; init: RequestInit; provider: ProviderId | null; model: string }
type Route = (c: Call) => Response | undefined;

function harness(routes: Route[] = [], opts: { canEncrypt?: boolean; keys?: ProviderId[]; stateData?: unknown; settingsData?: unknown } = {}) {
  const clock = { t: new Date(2026, 11, 21, 10, 0, 0).getTime() };
  const logs: string[] = [];
  const savedSettings: unknown[] = opts.settingsData ? [opts.settingsData] : [];
  const savedState: unknown[] = opts.stateData ? [opts.stateData] : [];
  const calls: Call[] = [];
  const disks = {} as Record<ProviderId, { data: Uint8Array | null }>;
  const vaults = {} as Record<ProviderId, AiKeyVault>;
  for (const p of PROVIDER_IDS) {
    const m = memoryVault(opts.canEncrypt ?? true);
    vaults[p] = m.vault;
    disks[p] = m.disk;
  }
  const f: typeof fetch = async (url, init) => {
    const call: Call = { url: String(url), init: init ?? {}, provider: providerOf(String(url)), model: modelOf(String(url), init) };
    calls.push(call);
    for (const r of routes) {
      const res = r(call);
      if (res) return res;
    }
    return json(200, okBody(call.url));
  };
  const svc = createAiService({
    vaults,
    store: { read: () => savedSettings[savedSettings.length - 1] ?? null, write: (v) => void savedSettings.push(JSON.parse(JSON.stringify(v))) },
    stateStore: { read: () => savedState[savedState.length - 1] ?? null, write: (v) => void savedState.push(JSON.parse(JSON.stringify(v))) },
    fetch: f,
    log: (l) => void logs.push(l),
    now: () => clock.t,
  });
  for (const p of opts.keys ?? []) svc.setKey(p, KEYS[p]);
  return { svc, vaults, disks, logs, savedSettings, savedState, calls, clock };
}
const models = (...ids: string[]) => ids.map((id) => ({ id, on: true }));
const modelCalls = (h: ReturnType<typeof harness>): string[] => h.calls.map((c) => `${c.provider}/${c.model}`);

// ------------------------------------------------------------------ keys never leak
test('keys: stored encrypted, never in settings, replies, logs or files', async () => {
  const h = harness([], { keys: ['gemini', 'groq', 'openrouter'] });
  const everything: unknown[] = [h.svc.getSettings()];
  everything.push(h.svc.setSettings({ order: ['groq', 'gemini', 'openrouter'] }));
  everything.push(await h.svc.ask({ task: 'lyrics', text: 'Verse 1\nhello' }));
  everything.push(await h.svc.test('openrouter'));
  everything.push(await h.svc.detectModels('groq'));
  everything.push(h.svc.setKey('custom', KEYS.custom));
  everything.push(h.svc.forgetKey('custom'));
  const seen = JSON.stringify(everything) + h.logs.join('\n') + JSON.stringify(h.savedSettings) + JSON.stringify(h.savedState);
  for (const bit of SECRET_BITS) assert.ok(!seen.includes(bit), `leaked: ${bit}`);
  for (const p of ['gemini', 'groq', 'openrouter'] as const) {
    assert.ok(!Buffer.from(h.disks[p].data ?? new Uint8Array()).toString().includes('SECRET'), `${p}: key on disk in clear`);
    assert.equal(h.svc.getSettings().providers[p].keySet, true);
    assert.equal('key' in h.svc.getSettings().providers[p], false);
  }
  assert.equal(h.svc.getSettings().providers.custom.keySet, false);
});
test('keys: sent to their own provider only, in a header, never in the address or body', async () => {
  const h = harness([], { keys: ['gemini', 'groq', 'openrouter'] });
  for (const p of ['gemini', 'groq', 'openrouter'] as const) {
    h.calls.length = 0;
    const r = await h.svc.test(p);
    assert.equal(r.ok, true, p);
    const c = h.calls[0];
    assert.equal(c.provider, p);
    assert.ok(!c.url.includes('SECRET') && !c.url.includes('GEMINIKEY'), `${p}: key in the address`);
    assert.ok(!String(c.init.body).includes('SECRET') && !String(c.init.body).includes('GEMINIKEY'));
    const headers = JSON.stringify(c.init.headers);
    assert.ok(headers.includes(KEYS[p]), `${p}: own key not sent`);
    for (const other of PROVIDER_IDS) if (other !== p) assert.ok(!headers.includes(KEYS[other]), `${p}: sent the ${other} key`);
  }
});
test('keys: provider errors and answers that echo a key are redacted', async () => {
  const echo: Route = (c) => json(401, { error: { message: `Incorrect API key provided: ${KEYS[c.provider as ProviderId]}. Authorization: Bearer ${KEYS[c.provider as ProviderId]}` } });
  const h = harness([echo], { keys: ['groq'] });
  const r = await h.svc.ask({ task: 'lyrics', text: 'x' });
  assert.equal(r.ok, false);
  assert.ok(!JSON.stringify(r).includes('SECRET') && !h.logs.join('\n').includes('SECRET'));
  const boom: Route = (c) => {
    throw new Error(`connect failed for ${KEYS[c.provider as ProviderId]}`);
  };
  const h2 = harness([boom], { keys: ['groq'] });
  const r2 = await h2.svc.ask({ task: 'lyrics', text: 'x' });
  assert.equal(r2.ok, false);
  assert.ok(!JSON.stringify(r2).includes('SECRET') && !h2.logs.join('').includes('SECRET'));
  const leak: Route = (c) => json(200, okBody(c.url, `your key is ${KEYS.groq}`));
  const h3 = harness([leak], { keys: ['groq'] });
  const r3 = await h3.svc.ask({ task: 'lyrics', text: 'x' });
  assert.ok(r3.ok && !r3.text.includes('SECRET'));
  assert.equal(redact(`x ${KEYS.groq} y ${encodeURIComponent(KEYS.groq)}`, [KEYS.groq]), 'x [key hidden] y [key hidden]');
  assert.ok(!redact('header x-api-key: abcdefghijklmnop').includes('abcdefghijkl'));
});
test('keys: no key = polite refusal and no network call; bad keys refused; first key switches the provider on', async () => {
  const h = harness();
  const r = await h.svc.ask({ task: 'lyrics', text: 'x' });
  assert.deepEqual([r.ok, h.calls.length], [false, 0]);
  assert.match(String((r as { error: string }).error), /No AI key/);
  for (const bad of ['', 'short', 'has space inside key 123', 42, null, 'x'.repeat(500)]) assert.equal(h.svc.setKey('groq', bad).ok, false);
  assert.equal(h.svc.setKey('nope', KEYS.groq).ok, false);
  assert.equal(h.svc.getSettings().ready, false);
  h.svc.setKey('groq', KEYS.groq);
  assert.equal(h.svc.getSettings().providers.groq.enabled, true);
  assert.equal(h.svc.getSettings().ready, true);
  h.svc.setSettings({ providers: { groq: { enabled: false } } });
  h.svc.setKey('groq', KEYS.groq); // a new key does not switch it back on
  assert.equal(h.svc.getSettings().providers.groq.enabled, false);
});
test('keys: without encryption the key lives in memory only and nothing is written', () => {
  const h = harness([], { canEncrypt: false });
  const r = h.svc.setKey('gemini', KEYS.gemini);
  assert.deepEqual([r.ok, r.keySet, r.keyStorage], [true, true, 'session']);
  assert.equal(h.disks.gemini.data, null);
});

// ------------------------------------------------------------------ chain inside a provider
const GEM_CHAIN = models('gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite');
test('chain: 429 on the biggest model goes down to the next model of the same provider', async () => {
  const h = harness([(c) => (c.model === 'gemini-2.5-pro' ? json(429, { error: { message: 'Quota exceeded, retry later' } }) : undefined)], { keys: ['gemini', 'groq'] });
  h.svc.setSettings({ providers: { gemini: { models: GEM_CHAIN } } });
  const r = await h.svc.ask({ task: 'lyrics', text: 'one' });
  assert.deepEqual([r.ok, r.ok && r.provider, r.ok && r.model], [true, 'gemini', 'gemini-2.5-flash']);
  assert.deepEqual(modelCalls(h), ['gemini/gemini-2.5-pro', 'gemini/gemini-2.5-flash']);
  const pub = h.svc.getSettings().providers.gemini;
  assert.ok(pub.models[0].cooldownSeconds > 0 && pub.models[1].cooldownSeconds === 0);
  assert.equal(pub.cooldownSeconds, 0); // the provider itself is fine
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 'two' }); // the resting model is skipped without a request
  assert.deepEqual(modelCalls(h), ['gemini/gemini-2.5-flash']);
});
test('chain: 5xx, timeout and empty answers also move on; switched-off models are skipped', async () => {
  const kinds: Route = (c) =>
    c.model === 'gemini-2.5-pro' ? json(503, { error: { message: 'overloaded' } }) : c.model === 'gemini-2.5-flash' ? json(200, { candidates: [] }) : undefined;
  const h = harness([kinds], { keys: ['gemini'] });
  h.svc.setSettings({ providers: { gemini: { models: [...GEM_CHAIN.slice(0, 2), { id: 'gemini-2.0-flash', on: false }, GEM_CHAIN[2]] } } });
  const r = await h.svc.ask({ task: 'lyrics', text: 'x' });
  assert.deepEqual([r.ok, r.ok && r.model], [true, 'gemini-2.5-flash-lite']);
  assert.ok(!modelCalls(h).includes('gemini/gemini-2.0-flash'));
  const slow: typeof fetch = (_u, init) => new Promise((_res, rej) => (init?.signal as AbortSignal).addEventListener('abort', () => rej(Object.assign(new Error('x'), { name: 'AbortError' }))));
  const saved: unknown[] = [];
  const svc = createAiService({ vaults: harness().vaults, store: { read: () => saved[saved.length - 1] ?? null, write: (v) => void saved.push(v) }, stateStore: { read: () => null, write: () => {} }, fetch: slow, log: () => {}, timeoutMs: 20 });
  svc.setKey('groq', KEYS.groq);
  const t = await svc.ask({ task: 'lyrics', text: 'x' });
  assert.deepEqual([t.ok, (t as { error?: string }).error], [false, BUSY_MESSAGE]);
});
test('chain: "no free quota" / billing / not found marks the model unavailable, remembered across restarts', async () => {
  const quota0: Route = (c) =>
    c.model === 'gemini-2.5-pro'
      ? json(429, { error: { message: 'Quota exceeded for metric generate_content_free_tier_requests, limit: 0' } })
      : c.model === 'gemini-2.5-flash'
        ? json(404, { error: { message: 'model not found' } })
        : undefined;
  const h = harness([quota0], { keys: ['gemini'] });
  h.svc.setSettings({ providers: { gemini: { models: GEM_CHAIN } } });
  const r = await h.svc.ask({ task: 'lyrics', text: 'a' });
  assert.deepEqual([r.ok, r.ok && r.model], [true, 'gemini-2.5-flash-lite']);
  const pub = h.svc.getSettings().providers.gemini.models;
  assert.deepEqual(pub.map((m) => m.unavailable), [true, true, false]);
  h.clock.t += 7 * 24 * 3_600_000; // a week later: still not tried again
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 'b' });
  assert.deepEqual(modelCalls(h), ['gemini/gemini-2.5-flash-lite']);
  // a new service with the same saved files still knows
  const h2 = harness([quota0], { keys: ['gemini'], stateData: h.savedState[h.savedState.length - 1], settingsData: h.savedSettings[h.savedSettings.length - 1] });
  assert.deepEqual(h2.svc.getSettings().providers.gemini.models.map((m) => m.unavailable), [true, true, false]);
  h2.svc.setSettings({ providers: { gemini: { resetUnavailable: true } } });
  assert.deepEqual(h2.svc.getSettings().providers.gemini.models.map((m) => m.unavailable), [false, false, false]);
});
test('chain: Retry-After is respected (no request until it has passed)', async () => {
  let limited = true;
  const ra: Route = () => (limited ? json(429, { error: { message: 'slow down' } }, { 'retry-after': '120' }) : undefined);
  const h = harness([ra], { keys: ['groq'] });
  h.svc.setSettings({ providers: { groq: { models: models('llama-3.3-70b-versatile') } } });
  assert.equal((await h.svc.ask({ task: 'lyrics', text: 'a' })).ok, false);
  limited = false;
  h.calls.length = 0;
  h.clock.t += 61_000;
  assert.equal((await h.svc.ask({ task: 'lyrics', text: 'b' })).ok, false); // still resting (120 s)
  assert.equal(h.calls.length, 0);
  h.clock.t += 61_000;
  assert.equal((await h.svc.ask({ task: 'lyrics', text: 'c' })).ok, true);
  assert.equal(h.calls.length, 1);
});

// ------------------------------------------------------------------ fallback between providers
test('fallback: whole chain fails -> next provider; the failed provider rests 60 s', async () => {
  const gemDown: Route = (c) => (c.provider === 'gemini' ? json(429, { error: { message: 'rate' } }) : undefined);
  const h = harness([gemDown], { keys: ['gemini', 'groq', 'openrouter'] });
  h.svc.setSettings({ providers: { gemini: { models: GEM_CHAIN.slice(0, 2) } } });
  const r = await h.svc.ask({ task: 'lyrics', text: 'a' });
  assert.deepEqual([r.ok, r.ok && r.provider], [true, 'groq']);
  assert.deepEqual(modelCalls(h).filter((x) => x.startsWith('gemini')).length, 2); // both gemini models tried once
  const pub = h.svc.getSettings().providers.gemini;
  assert.ok(pub.cooldownSeconds > 0 && pub.cooldownSeconds <= 60);
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 'b' });
  assert.ok(h.calls.every((c) => c.provider !== 'gemini'), 'gemini was called while resting');
  h.clock.t += 61_000;
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 'c' });
  assert.equal(h.calls[0].provider, 'gemini'); // rested, so first in the order again
});
test('fallback: the operator order decides; one pass only; all fail gives the plain message', async () => {
  const allDown: Route = () => json(500, { error: { message: 'down' } });
  const h = harness([allDown], { keys: ['gemini', 'groq', 'openrouter'] });
  h.svc.setSettings({ order: ['openrouter', 'groq', 'gemini'] });
  const r = await h.svc.ask({ task: 'lyrics', text: 'a' });
  assert.deepEqual(r, { ok: false, error: BUSY_MESSAGE });
  assert.deepEqual(modelCalls(h).map((x) => x.split('/')[0]), ['openrouter', 'groq', 'gemini']);
  assert.equal(h.calls.length, 3); // never loops
  h.calls.length = 0;
  assert.deepEqual(await h.svc.ask({ task: 'lyrics', text: 'b' }), { ok: false, error: BUSY_MESSAGE });
  assert.equal(h.calls.length, 0); // every provider is resting: no request at all
});
test('fallback: a refused key (401) stops that provider until a new key is saved', async () => {
  let bad = true;
  const refuse: Route = (c) => (c.provider === 'groq' && bad ? json(401, { error: { message: 'Invalid API Key' } }) : undefined);
  const h = harness([refuse], { keys: ['groq', 'openrouter'] });
  h.svc.setSettings({ order: ['groq', 'openrouter', 'gemini'] });
  const r = await h.svc.ask({ task: 'lyrics', text: 'a' });
  assert.deepEqual([r.ok, r.ok && r.provider], [true, 'openrouter']);
  assert.equal(h.svc.getSettings().providers.groq.authFailed, true);
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 'b' });
  assert.ok(h.calls.every((c) => c.provider !== 'groq'));
  bad = false;
  h.svc.setKey('groq', KEYS.groq);
  assert.equal(h.svc.getSettings().providers.groq.authFailed, false);
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 'c' });
  assert.equal(h.calls[0].provider, 'groq');
});
test('fallback: only provider with a refused key -> clear message', async () => {
  const h = harness([() => json(401, { error: { message: 'no' } })], { keys: ['groq'] });
  const r = await h.svc.ask({ task: 'lyrics', text: 'a' });
  assert.match(String((r as { error: string }).error), /key was refused/);
});

// ------------------------------------------------------------------ cache and daily counters
test('cache: same task and text = no new request; another text or task = a request', async () => {
  const h = harness([], { keys: ['groq'] });
  const a = await h.svc.ask({ task: 'lyrics', text: 'Verse 1\nhello' });
  const b = await h.svc.ask({ task: 'lyrics', text: 'Verse 1\nhello' });
  assert.equal(h.calls.length, 1);
  assert.deepEqual([a.ok, b.ok, b.ok && b.cached, b.ok && b.text], [true, true, true, 'OK']);
  await h.svc.ask({ task: 'lyrics', text: 'Verse 1\nhello again' });
  await h.svc.ask({ task: 'translate', text: 'Verse 1\nhello', from: 'en', to: 'sw', content: 'song' });
  await h.svc.ask({ task: 'translate', text: 'Verse 1\nhello', from: 'en', to: 'sw', content: 'song' });
  assert.equal(h.calls.length, 3);
  assert.equal(h.svc.getSettings().providers.groq.usedToday, 3); // cache hits are not requests
});
test('daily counter: per provider and per model, warn at 80%, skip at the limit, reset next day, saved on disk', async () => {
  const h = harness([], { keys: ['groq', 'openrouter'] });
  h.svc.setSettings({ order: ['groq', 'openrouter', 'gemini'], providers: { groq: { dailyLimit: 5, models: models('llama-3.3-70b-versatile', 'llama-3.1-8b-instant') } } });
  for (let i = 0; i < 3; i++) await h.svc.ask({ task: 'lyrics', text: `t${i}` });
  let g = h.svc.getSettings().providers.groq;
  assert.deepEqual([g.usedToday, g.warn, g.models[0].usedToday], [3, false, 3]);
  await h.svc.ask({ task: 'lyrics', text: 't3' });
  g = h.svc.getSettings().providers.groq;
  assert.deepEqual([g.usedToday, g.warn], [4, true]); // 80% of 5
  await h.svc.ask({ task: 'lyrics', text: 't4' });
  h.calls.length = 0;
  const r = await h.svc.ask({ task: 'lyrics', text: 't5' }); // groq is at its limit: next provider
  assert.deepEqual([r.ok, r.ok && r.provider], [true, 'openrouter']);
  assert.equal(h.svc.getSettings().providers.groq.usedToday, 5);
  assert.ok(JSON.stringify(h.savedState[h.savedState.length - 1]).includes('"groq":5'));
  h.clock.t += 24 * 3_600_000;
  assert.equal(h.svc.getSettings().providers.groq.usedToday, 0);
  h.calls.length = 0;
  await h.svc.ask({ task: 'lyrics', text: 't6' });
  assert.equal(h.calls[0].provider, 'groq');
  const only = harness([], { keys: ['groq'] });
  only.svc.setSettings({ providers: { groq: { dailyLimit: 1 } } });
  await only.svc.ask({ task: 'lyrics', text: 'a' });
  const out = await only.svc.ask({ task: 'lyrics', text: 'b' });
  assert.match(String((out as { error: string }).error), /limit is used up/);
});

// ------------------------------------------------------------------ privacy
test('privacy: sermon text skips providers that may train on it (setting ON by default); songs and translation do not', async () => {
  const h = harness([], { keys: ['gemini', 'groq'] });
  assert.equal(h.svc.getSettings().blockSermonOnTrainers, true);
  assert.equal(h.svc.getSettings().sermonReady, false);
  const blocked = await h.svc.ask({ task: 'sermon', text: 'Today we talk about faith and more' });
  assert.equal(blocked.ok, false);
  assert.match(String((blocked as { error: string }).error), /may train/);
  assert.equal(h.calls.length, 0);
  assert.equal((await h.svc.ask({ task: 'lyrics', text: 'Verse 1\nx' })).ok, true); // allowed
  assert.equal((await h.svc.ask({ task: 'translate', text: 'Hello', from: 'en', to: 'sw', content: 'verse' })).ok, true);
  h.svc.setSettings({ providers: { groq: { mayTrain: false } } }); // the operator knows better for this one
  assert.equal(h.svc.getSettings().sermonReady, true);
  h.calls.length = 0;
  const r = await h.svc.ask({ task: 'sermon', text: 'Today we talk about faith and more' });
  assert.deepEqual([r.ok, r.ok && r.provider], [true, 'groq']);
  assert.ok(h.calls.every((c) => c.provider === 'groq'));
  h.svc.setSettings({ blockSermonOnTrainers: false, order: ['gemini', 'groq', 'openrouter'] });
  h.calls.length = 0;
  await h.svc.ask({ task: 'sermon', text: 'A different sermon text for the cache' });
  assert.equal(h.calls[0].provider, 'gemini');
});

// ------------------------------------------------------------------ detect models, test button, custom
test('model order rule: Pro > Flash > Flash-Lite, 120b > 27b > 8b, newer version first', () => {
  assert.deepEqual(
    sortModels(['gemini-2.5-flash-lite', 'gemini-2.0-flash', 'gemini-2.5-pro', 'gemini-2.5-flash', 'gemma-3-27b-it', 'gemini-2.0-flash-lite']),
    ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.0-flash', 'gemini-2.5-flash-lite', 'gemini-2.0-flash-lite', 'gemma-3-27b-it'],
  );
  assert.deepEqual(
    sortModels(['llama-3.1-8b-instant', 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'gemma2-9b-it', 'qwen/qwen3-32b', 'mixtral-8x7b-32768']),
    ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'mixtral-8x7b-32768', 'qwen/qwen3-32b', 'gemma2-9b-it', 'llama-3.1-8b-instant'],
  );
  assert.equal(sizeScore('qwen3-30b-a3b:free'), 30); // "a3b" is the active size, not the size
  assert.equal(sizeScore('mystery-model'), 1);
  assert.deepEqual(mergeDetected([{ id: 'llama-3.1-8b-instant', on: false }], ['llama-3.1-8b-instant', 'llama-3.3-70b-versatile']), [
    { id: 'llama-3.3-70b-versatile', on: true },
    { id: 'llama-3.1-8b-instant', on: false },
  ]);
});
test('detect models: Gemini (generateContent only), Groq (chat models), OpenRouter (:free), custom', async () => {
  const lists: Route = (c) => {
    if (c.init.method !== 'GET') return undefined;
    if (c.provider === 'gemini') return json(200, { models: [
      { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent', 'countTokens'] },
      { name: 'models/gemini-2.5-pro', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/text-embedding-004', supportedGenerationMethods: ['embedContent'] },
      { name: 'models/gemini-2.5-flash-preview-tts', supportedGenerationMethods: ['generateContent'] },
      { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
    ] });
    if (c.provider === 'groq') return json(200, { data: [{ id: 'llama-3.1-8b-instant' }, { id: 'whisper-large-v3' }, { id: 'openai/gpt-oss-120b' }, { id: 'llama-guard-4-12b' }, { id: 'old-model', active: false }] });
    if (c.provider === 'openrouter') return json(200, { data: [{ id: 'meta-llama/llama-3.3-70b-instruct:free' }, { id: 'openai/gpt-4o' }, { id: 'google/gemma-3-27b-it:free' }, { id: 'x/img:free', architecture: { output_modalities: ['image'] } }] });
    return json(200, { data: [{ id: 'llama3' }] });
  };
  const h = harness([lists], { keys: ['gemini', 'groq', 'openrouter'] });
  const ids = async (p: ProviderId) => {
    const r = await h.svc.detectModels(p);
    assert.equal(r.ok, true, p);
    return r.ok ? r.settings.providers[p].models.map((m) => m.id) : [];
  };
  assert.deepEqual(await ids('gemini'), ['gemini-2.5-pro', 'gemini-2.5-flash', 'gemini-2.5-flash-lite']);
  assert.deepEqual(await ids('groq'), ['openai/gpt-oss-120b', 'llama-3.1-8b-instant']);
  assert.deepEqual(await ids('openrouter'), ['meta-llama/llama-3.3-70b-instruct:free', 'google/gemma-3-27b-it:free']);
  assert.ok(h.calls.every((c) => !c.url.includes('SECRET') && !c.url.includes('GEMINIKEY')));
  assert.deepEqual(parseModelList('gemini', 'nonsense'), []);
  assert.deepEqual(listRequest('custom', null, ''), { error: 'Type the address first.' });
  const noKey = await h.svc.detectModels('gemini').then(() => harness().svc.detectModels('gemini'));
  assert.equal(noKey.ok, false);
  const refused = harness([() => json(403, { error: { message: `bad key ${KEYS.gemini}` } })], { keys: ['gemini'] });
  const rr = await refused.svc.detectModels('gemini');
  assert.ok(!rr.ok && !rr.error.includes('GEMINIKEY'));
});
test('test button: one provider only, works while it is switched off, uses its chain', async () => {
  const h = harness([(c) => (c.model === 'gemini-2.5-pro' ? json(429, { error: { message: 'x' } }) : undefined)], { keys: ['gemini', 'groq'] });
  h.svc.setSettings({ providers: { gemini: { enabled: false, models: GEM_CHAIN } } });
  const r = await h.svc.test('gemini');
  assert.deepEqual([r.ok, r.ok && r.model], [true, 'gemini-2.5-flash']);
  assert.ok(h.calls.every((c) => c.provider === 'gemini'));
  assert.equal((await harness().svc.test('groq')).ok, false);
});
test('custom address: works with no key; Gemma gets no system instruction', async () => {
  const h = harness();
  assert.equal(h.svc.setSettings({ providers: { custom: { enabled: true, baseUrl: 'http://localhost:11434/v1/', models: models('llama3') } } }).ok, true);
  assert.equal(h.svc.getSettings().ready, true);
  const r = await h.svc.ask({ task: 'lyrics', text: 'x' });
  assert.deepEqual([r.ok, h.calls[0].url, 'authorization' in (h.calls[0].init.headers as object)], [true, 'http://localhost:11434/v1/chat/completions', false]);
  const g = buildRequest({ provider: 'gemini', model: 'gemma-3-27b-it', baseUrl: '', key: 'k' }, 'RULES', 'TEXT') as { body: string };
  assert.ok(!g.body.includes('systemInstruction') && g.body.includes('RULES') && g.body.includes('TEXT'));
  const flash = buildRequest({ provider: 'gemini', model: 'gemini-2.5-flash', baseUrl: '', key: 'k' }, 'RULES', 'TEXT') as { body: string };
  assert.ok(flash.body.includes('systemInstruction'));
});

// ------------------------------------------------------------------ requests and settings are validated
test('requests: tasks are validated; only fixed prompts reach the provider', () => {
  assert.equal(parseTask({ task: 'lyrics', text: '' }), null);
  assert.equal(parseTask({ task: 'lyrics', text: 'x'.repeat(13_000) }), null);
  assert.equal(parseTask({ task: 'chat', text: 'anything' }), null);
  assert.equal(parseTask({ kind: 'lyrics', text: 'old shape' }), null);
  assert.equal(parseTask({ task: 'translate', text: 'a', from: 'en', to: 'en', content: 'song' }), null);
  assert.deepEqual(parseTask({ task: 'translate', text: 'a', from: 'en', to: 'sw', content: 'verse', extra: 1 }), { task: 'translate', text: 'a', from: 'en', to: 'sw', content: 'verse' });
  assert.match(buildPrompt({ task: 'lyrics', text: 'x' }).system, /never add, invent, continue or complete any lyrics/);
});
test('settings: validated (order, models, limit, custom address)', () => {
  const h = harness();
  assert.equal(h.svc.setSettings({ order: ['nope'] }).ok, false);
  assert.equal(h.svc.setSettings({ providers: { nope: {} } }).ok, false);
  assert.equal(h.svc.setSettings({ providers: { groq: { models: [{ id: 'bad model!', on: true }] } } }).ok, false);
  assert.equal(h.svc.setSettings({ providers: { groq: { dailyLimit: -1 } } }).ok, false);
  assert.equal(h.svc.setSettings({ providers: { groq: { dailyLimit: 1.5 } } }).ok, false);
  assert.equal(h.svc.setSettings({ providers: { custom: { baseUrl: 'http://example.com/v1' } } }).ok, false);
  assert.equal(h.svc.setSettings({ providers: { custom: { baseUrl: 'https://u:p@example.com/v1' } } }).ok, false);
  const ok = h.svc.setSettings({ order: ['openrouter'], providers: { groq: { models: models('a-1', 'b-2', 'a-1'), dailyLimit: 30 } } });
  assert.equal(ok.ok, true);
  const s = h.svc.getSettings();
  assert.deepEqual(s.order, ['openrouter', 'gemini', 'groq', 'custom']);
  assert.deepEqual(s.providers.groq.models.map((m) => m.id), ['a-1', 'b-2']);
  assert.equal(validateBaseUrl('https://api.example.com/v1/?a=1').ok && (validateBaseUrl('https://api.example.com/v1/?a=1') as { url: string }).url, 'https://api.example.com/v1');
});
test('import by address: public https pages only', async () => {
  const html: Route = () => new Response('<html><body><p>Verse 1</p><p>words here</p></body></html>', { status: 200, headers: { 'content-type': 'text/html' } });
  const h = harness([html]);
  for (const bad of ['http://example.com/a', 'https://localhost/a', 'https://192.168.1.5/a', 'https://127.0.0.1/a', 'ftp://x.org', 'not a url', 'https://u:p@example.com/']) {
    assert.equal((await h.svc.fetchUrl(bad)).ok, false, bad);
  }
  assert.deepEqual(await h.svc.fetchUrl('https://example.com/song'), { ok: true, text: 'Verse 1\n\nwords here' });
});
