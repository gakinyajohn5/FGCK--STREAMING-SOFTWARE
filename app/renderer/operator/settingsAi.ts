/**
 * AI section of the Settings window (the merger puts <section id="aiSettingsSection"> in the settings dialog and calls
 * `renderAiSettings($('aiSettingsSection'))` from settings.ts, see REQUESTS.md).
 * Per provider (Gemini, Groq, OpenRouter, custom URL): on/off, order (drag or arrows), key (write-only, shown as dots),
 * model chain (detect, drag, on/off), daily limit with a "used today" counter, privacy note, Test.
 * Keys go to the main process and are never shown again. Everything is optional.
 */
import { getAiStatus, onAiStatus, refreshAiStatus } from '../../ai/status';
import { PROVIDER_IDS, PROVIDER_SITES, DEFAULT_MODELS, type AiSettingsUpdate, type ModelEntry, type ProviderId, type ProviderPublic } from '../../ai/types';
import { L, bridge, esc, injectStyles } from '../../ai/ui';

const CSS = `
.ai-prov{border:1px solid rgba(128,128,128,.4);border-radius:8px;padding:8px;margin:8px 0;display:flex;flex-direction:column;gap:6px}
.ai-prov.over,.ai-model.over{outline:2px dashed currentColor}
.ai-grip{cursor:grab;user-select:none;padding:0 4px}
.ai-models{list-style:none;margin:0;padding:0;display:flex;flex-direction:column;gap:2px}
.ai-model{display:flex;gap:6px;align-items:center;flex-wrap:wrap}
.ai-model .id{flex:1 1 160px;overflow-wrap:anywhere}
.ai-model.off .id{opacity:.55}
.ai-badge{font-size:11px;opacity:.8}
.ai-warnline{font-weight:600}
`;

const move = <T,>(list: T[], from: number, to: number): T[] => {
  const out = list.slice();
  const [x] = out.splice(from, 1);
  out.splice(Math.max(0, Math.min(out.length, to)), 0, x);
  return out;
};

export function renderAiSettings(container: HTMLElement): void {
  injectStyles();
  if (!document.getElementById('ai-settings-styles')) {
    const st = document.createElement('style');
    st.id = 'ai-settings-styles';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  const b = bridge();
  const messages: Partial<Record<ProviderId | 'top', string>> = {};
  let dragging: string | null = null;
  const noBridge = !b.aiGetSettings || !b.aiSetKey || !b.aiAsk;

  async function apply(update: AiSettingsUpdate, who: ProviderId | 'top' = 'top'): Promise<boolean> {
    const r = await b.aiSetSettings?.(update);
    if (r && !r.ok) {
      messages[who] = r.error;
      paint();
      return false;
    }
    await refreshAiStatus(b);
    return true;
  }

  function modelRow(p: ProviderPublic, m: ProviderPublic['models'][number], i: number): string {
    const rest = m.cooldownSeconds > 0 ? ` · ${esc(L('ai.prov.resting', { s: m.cooldownSeconds }))}` : '';
    return `<li class="ai-model ${m.on && !m.unavailable ? '' : 'off'}" data-drop="model:${p.id}:${i}">
      <span class="ai-grip" draggable="true" data-drag="model:${p.id}:${i}" title="${esc(L('ai.prov.drag'))}">⠿</span>
      <input type="checkbox" data-f="modelOn" data-p="${p.id}" data-i="${i}" ${m.on ? 'checked' : ''} aria-label="${esc(L('ai.prov.modelOn'))}">
      <span class="id">${esc(m.id)}</span>
      <span class="ai-badge">${m.unavailable ? `${esc(L('ai.prov.unavailable'))} · ` : ''}${esc(L('ai.prov.modelUsed', { n: m.usedToday }))}${rest}</span>
      <button class="plain small" type="button" data-a="modelUp" data-p="${p.id}" data-i="${i}" aria-label="${esc(L('ai.prov.up'))}">▲</button>
      <button class="plain small" type="button" data-a="modelDown" data-p="${p.id}" data-i="${i}" aria-label="${esc(L('ai.prov.down'))}">▼</button>
      <button class="plain small" type="button" data-a="modelDel" data-p="${p.id}" data-i="${i}" aria-label="${esc(L('ai.prov.remove'))}">✕</button></li>`;
  }

  function card(p: ProviderPublic): string {
    const site = PROVIDER_SITES[p.id];
    const used = p.dailyLimit > 0 ? L('ai.prov.used', { used: p.usedToday, limit: p.dailyLimit }) : L('ai.prov.usedNoLimit', { used: p.usedToday });
    const keyState = p.keySet ? `${L('ai.prov.keySet')}${p.keyStorage === 'session' ? ` ${L('ai.prov.session')}` : ''}` : L('ai.prov.keyNone');
    const order = getAiStatus()?.order ?? [];
    const pos = order.indexOf(p.id);
    const anyUnavail = p.models.some((m) => m.unavailable);
    return `<div class="ai-prov" data-p="${p.id}" data-drop="prov:${p.id}">
      <div class="row">
        <span class="ai-grip" draggable="true" data-drag="prov:${p.id}" title="${esc(L('ai.prov.drag'))}">⠿</span>
        <label class="check"><input type="checkbox" data-f="enabled" data-p="${p.id}" ${p.enabled ? 'checked' : ''}> <b>${esc(p.label)}</b>${site ? ` <span class="ai-badge">${esc(site)}</span>` : ''}</label>
        <span class="gap"></span>
        <button class="plain small" type="button" data-a="provUp" data-p="${p.id}" ${pos <= 0 ? 'disabled' : ''} aria-label="${esc(L('ai.prov.up'))}">▲</button>
        <button class="plain small" type="button" data-a="provDown" data-p="${p.id}" ${pos >= order.length - 1 ? 'disabled' : ''} aria-label="${esc(L('ai.prov.down'))}">▼</button>
      </div>
      <p class="hint ${p.warn ? 'ai-warnline' : ''}">${esc(used)}${p.warn ? ` — ${esc(L('ai.prov.warn'))}` : ''}${p.cooldownSeconds > 0 ? ` · ${esc(L('ai.prov.resting', { s: p.cooldownSeconds }))}` : ''}</p>
      <p class="hint">${esc(L(`ai.priv.${p.id}`))}</p>
      <label class="check"><input type="checkbox" data-f="mayTrain" data-p="${p.id}" ${p.mayTrain ? 'checked' : ''}> ${esc(L('ai.prov.trainBox'))}</label>
      ${p.id === 'custom' ? `<label class="field">${esc(L('ai.prov.address'))}<input type="text" data-f="baseUrl" data-p="${p.id}" value="${esc(p.baseUrl)}" maxlength="300" autocomplete="off" spellcheck="false"></label>` : ''}
      <label class="field">${esc(L('ai.prov.key'))}
        <span class="row"><input type="password" data-f="key" data-p="${p.id}" placeholder="${esc(L('ai.prov.keyPh'))}" maxlength="400" autocomplete="off" spellcheck="false">
        <button class="plain" type="button" data-a="saveKey" data-p="${p.id}">${esc(L('ai.prov.saveKey'))}</button>
        <button class="plain" type="button" data-a="forgetKey" data-p="${p.id}">${esc(L('ai.prov.forget'))}</button></span></label>
      <p class="hint">${esc(keyState)}${p.authFailed ? ` <b>${esc(L('ai.prov.authFailed'))}</b>` : ''}</p>
      <label class="field">${esc(L('ai.prov.limit'))}<input type="number" class="num" min="0" max="100000" step="1" data-f="dailyLimit" data-p="${p.id}" value="${p.dailyLimit}"></label>
      <p class="hint">${esc(L('ai.prov.limitHint'))}</p>
      <div><b>${esc(L('ai.prov.models'))}</b>
        ${p.models.length ? `<ul class="ai-models">${p.models.map((m, i) => modelRow(p, m, i)).join('')}</ul>` : `<p class="hint">${esc(L('ai.prov.noModels'))}</p>`}
      </div>
      <div class="row"><input type="text" data-f="newModel" data-p="${p.id}" placeholder="${esc(DEFAULT_MODELS[p.id] || 'model-name')}" maxlength="120" aria-label="${esc(L('ai.prov.addModel'))}" autocomplete="off" spellcheck="false">
        <button class="plain" type="button" data-a="addModel" data-p="${p.id}">${esc(L('ai.prov.add'))}</button></div>
      <div class="row">
        <button class="plain" type="button" data-a="detect" data-p="${p.id}">${esc(L('ai.prov.detect'))}</button>
        <button class="plain" type="button" data-a="test" data-p="${p.id}">${esc(L('ai.prov.test'))}</button>
        ${anyUnavail ? `<button class="plain" type="button" data-a="resetUnavail" data-p="${p.id}">${esc(L('ai.prov.resetUnavail'))}</button>` : ''}
      </div>
      <p class="hint" role="status">${esc(messages[p.id] ?? '')}</p>
    </div>`;
  }

  function paint(): void {
    const s = getAiStatus();
    // Keep what the operator is typing: key boxes and the new-model boxes survive a redraw.
    const typed = new Map<string, string>();
    container.querySelectorAll<HTMLInputElement>('[data-f=key],[data-f=newModel]').forEach((i) => i.value && typed.set(`${i.dataset.f}:${i.dataset.p}`, i.value));
    const focus = document.activeElement instanceof HTMLElement && container.contains(document.activeElement) ? `${document.activeElement.dataset.f ?? ''}:${document.activeElement.dataset.p ?? ''}` : '';
    if (noBridge || !s) {
      container.innerHTML = `<p class="hint">${esc(L('ai.settings.optional'))}</p><p class="hint">${esc(L('ai.settings.noBridge'))}</p>`;
      return;
    }
    container.innerHTML = `<p class="hint">${esc(L('ai.settings.optional'))}</p>
      <label class="check"><input type="checkbox" data-f="block" ${s.blockSermonOnTrainers ? 'checked' : ''}> ${esc(L('ai.settings.block'))}</label>
      <p class="hint">${esc(L('ai.settings.blockHint'))}</p>
      <p class="hint" role="status">${esc(messages.top ?? '')}</p>
      ${s.order.map((id) => card(s.providers[id])).join('')}`;
    typed.forEach((v, k) => {
      const [f, p] = k.split(':');
      const el = container.querySelector<HTMLInputElement>(`[data-f=${f}][data-p=${p}]`);
      if (el) el.value = v;
    });
    if (focus) {
      const [f, p] = focus.split(':');
      container.querySelector<HTMLElement>(`[data-f=${f}][data-p=${p}]`)?.focus();
    }
  }

  const pub = (p: ProviderId): ProviderPublic | undefined => getAiStatus()?.providers[p];
  const setModels = (p: ProviderId, list: ModelEntry[]): Promise<boolean> => apply({ providers: { [p]: { models: list.map(({ id, on }) => ({ id, on })) } } }, p);

  container.addEventListener('click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLElement>('[data-a]');
    if (!btn || noBridge) return;
    const p = btn.dataset.p as ProviderId;
    const i = Number(btn.dataset.i);
    const cur = pub(p);
    void (async () => {
      messages[p] = '';
      switch (btn.dataset.a) {
        case 'provUp':
        case 'provDown': {
          const order = getAiStatus()?.order ?? [];
          const at = order.indexOf(p);
          await apply({ order: move(order, at, at + (btn.dataset.a === 'provUp' ? -1 : 1)) });
          break;
        }
        case 'modelUp':
        case 'modelDown':
          if (cur) await setModels(p, move(cur.models, i, i + (btn.dataset.a === 'modelUp' ? -1 : 1)));
          break;
        case 'modelDel':
          if (cur) await setModels(p, cur.models.filter((_, k) => k !== i));
          break;
        case 'addModel': {
          const input = container.querySelector<HTMLInputElement>(`[data-f=newModel][data-p=${p}]`);
          const id = input?.value.trim() ?? '';
          if (id && cur && !cur.models.some((m) => m.id === id)) {
            if (input) input.value = '';
            await setModels(p, [{ id, on: true, unavailable: false, usedToday: 0, cooldownSeconds: 0 }, ...cur.models]);
          }
          break;
        }
        case 'saveKey': {
          const input = container.querySelector<HTMLInputElement>(`[data-f=key][data-p=${p}]`);
          const value = input?.value ?? '';
          if (input) input.value = ''; // the window never keeps the key
          const r = await b.aiSetKey?.(p, value);
          messages[p] = r?.ok ? L('ai.prov.keySaved') : r?.error ?? '';
          await refreshAiStatus(b);
          break;
        }
        case 'forgetKey':
          await b.aiForgetKey?.(p);
          messages[p] = L('ai.prov.keyRemoved');
          await refreshAiStatus(b);
          break;
        case 'detect': {
          messages[p] = L('ai.prov.testing');
          paint();
          const r = await b.aiDetectModels?.(p);
          messages[p] = r?.ok ? L('ai.prov.detected', { n: r.settings.providers[p].models.length }) : r?.error ?? '';
          await refreshAiStatus(b);
          break;
        }
        case 'test': {
          messages[p] = L('ai.prov.testing');
          paint();
          const r = await b.aiTest?.(p);
          messages[p] = r?.ok ? L('ai.prov.testOk', { model: r.model ?? '' }) : r?.error ?? '';
          await refreshAiStatus(b);
          break;
        }
        case 'resetUnavail':
          await apply({ providers: { [p]: { resetUnavailable: true } } }, p);
          break;
      }
      paint();
    })();
  });

  container.addEventListener('change', (e) => {
    const el = e.target as HTMLInputElement;
    const f = el.dataset.f;
    const p = el.dataset.p as ProviderId;
    if (!f || noBridge || f === 'key' || f === 'newModel') return;
    void (async () => {
      messages[p] = '';
      const cur = pub(p);
      if (f === 'block') await apply({ blockSermonOnTrainers: el.checked });
      else if (f === 'enabled') await apply({ providers: { [p]: { enabled: el.checked } } }, p);
      else if (f === 'mayTrain') await apply({ providers: { [p]: { mayTrain: el.checked } } }, p);
      else if (f === 'dailyLimit') await apply({ providers: { [p]: { dailyLimit: Math.max(0, Math.floor(Number(el.value) || 0)) } } }, p);
      else if (f === 'baseUrl') await apply({ providers: { [p]: { baseUrl: el.value } } }, p);
      else if (f === 'modelOn' && cur) await setModels(p, cur.models.map((m, k) => (k === Number(el.dataset.i) ? { ...m, on: el.checked } : m)));
      paint();
    })();
  });
  container.addEventListener('keydown', (e) => {
    const el = e.target as HTMLInputElement;
    if (e.key === 'Enter' && el.dataset.f === 'newModel') container.querySelector<HTMLElement>(`[data-a=addModel][data-p=${el.dataset.p}]`)?.click();
    if (e.key === 'Enter' && el.dataset.f === 'key') container.querySelector<HTMLElement>(`[data-a=saveKey][data-p=${el.dataset.p}]`)?.click();
  });

  // Drag and drop (the arrows do the same for keyboard users).
  container.addEventListener('dragstart', (e) => {
    const g = (e.target as HTMLElement).closest<HTMLElement>('[data-drag]');
    dragging = g?.dataset.drag ?? null;
    if (g && e.dataTransfer) {
      e.dataTransfer.setData('text/plain', dragging ?? '');
      e.dataTransfer.effectAllowed = 'move';
    }
  });
  container.addEventListener('dragover', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]');
    if (!dragging || !t) return;
    const [kind, p] = dragging.split(':');
    const [tk, tp] = (t.dataset.drop ?? '').split(':');
    if (kind === tk && (kind === 'prov' || p === tp)) {
      e.preventDefault();
      t.classList.add('over');
    }
  });
  container.addEventListener('dragleave', (e) => (e.target as HTMLElement).closest<HTMLElement>('[data-drop]')?.classList.remove('over'));
  container.addEventListener('drop', (e) => {
    const t = (e.target as HTMLElement).closest<HTMLElement>('[data-drop]');
    const from = dragging;
    dragging = null;
    container.querySelectorAll('.over').forEach((x) => x.classList.remove('over'));
    if (!from || !t) return;
    e.preventDefault();
    const [kind, p, fi] = from.split(':');
    const [tk, tp, ti] = (t.dataset.drop ?? '').split(':');
    if (kind !== tk) return;
    if (kind === 'prov') {
      const order = getAiStatus()?.order ?? [];
      void apply({ order: move(order, order.indexOf(p as ProviderId), order.indexOf(tp as ProviderId)) }).then(paint);
    } else if (p === tp) {
      const cur = pub(p as ProviderId);
      if (cur) void setModels(p as ProviderId, move(cur.models, Number(fi), Number(ti))).then(paint);
    }
  });

  onAiStatus(() => {
    if (dragging === null) paint();
  });
  // Counters and "resting" times change while the studio runs: refresh now and then, only while this section is visible.
  window.setInterval(() => {
    if (container.offsetParent !== null && !container.contains(document.activeElement)) void refreshAiStatus(b);
  }, 15_000);
  void refreshAiStatus(b);
  paint();
}

export { PROVIDER_IDS };
