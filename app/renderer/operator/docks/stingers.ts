/** The Stingers part of the Transitions dock. */
import { $, on } from '../core/ctx';
import { t } from '../core/i18n';
import type { StingerItem } from '../../../shared/stingers';
import { choose, chosen, initStingerState, probe, setItems, stingerApi } from '../core/stinger';

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, props: Partial<HTMLElementTagNameMap[K]> = {}): HTMLElementTagNameMap[K] =>
  Object.assign(document.createElement(tag), props);

/** Plays over the Preview box only: nothing live changes. */
async function test(s: StingerItem, say: (m: string) => void): Promise<void> {
  const host = document.getElementById('monPreview');
  document.getElementById('stingerTest')?.remove();
  if (!host || s.missing || (await probe(s.url)) === null) return say(t('op.stinger.bad'));
  say('');
  const box = el('div', { id: 'stingerTest' });
  box.style.cssText = 'position:absolute;inset:0;z-index:50;pointer-events:none';
  const v = el('video', { src: s.url, volume: s.volume / 100 });
  v.style.cssText = 'width:100%;height:100%;object-fit:contain';
  const mark = el('div');
  mark.style.cssText = 'position:absolute;left:4px;top:4px;background:#000;color:#fff;padding:2px 6px';
  box.append(v, mark);
  host.append(box);
  v.ontimeupdate = () => { if (v.currentTime * 1000 >= s.cutMs) mark.textContent = t('op.stinger.changed'); };
  v.onended = v.onerror = () => box.remove();
  setTimeout(() => box.remove(), 15_000);
  void v.play().catch(() => { box.remove(); say(t('op.stinger.bad')); });
}

export function initStingers(): void {
  const api = stingerApi();
  if (!api) return;
  const root = el('div', { id: 'stingers' });
  $('transitions').append(root);
  let list: StingerItem[] = [];
  let message = '';
  const say = (m: string): void => { message = m; render(); };
  const take = (next: StingerItem[]): void => { list = next; setItems(next); render(); };

  function render(): void {
    root.replaceChildren();
    const use = el('select');
    use.add(new Option(t('op.stinger.off'), ''));
    for (const s of list) use.add(new Option(s.name, s.id));
    use.value = list.some((s) => s.id === chosen()) ? chosen() : '';
    use.onchange = () => choose(use.value);
    const label = el('label', { className: 'field' });
    label.append(t('op.stinger.use'), use);
    const add = el('button', { textContent: t('op.stinger.import'), className: 'plain', type: 'button' });
    add.onclick = () => void api!.import().then((r) => { message = r.error ? t(`op.stinger.error.${r.error}`) : ''; take(r.items); });
    root.append(label, add, el('div', { textContent: message }));

    for (const s of list) {
      const row = el('fieldset');
      const field = (text: string, input: HTMLInputElement, change: () => object): void => {
        const l = el('label', { className: 'field' });
        l.append(text, input);
        input.onchange = () => void api!.update(s.id, change()).then(take);
        row.append(l);
      };
      const name = el('input', { value: s.name, maxLength: 60 });
      const at = el('input', { type: 'number', min: '0', max: '10000', step: '50', value: String(s.cutMs) });
      const volume = el('input', { type: 'range', min: '0', max: '100', value: String(s.volume) });
      field(t('op.stinger.name'), name, () => ({ name: name.value }));
      field(t('op.stinger.at'), at, () => ({ cutMs: Number(at.value) }));
      field(t('op.stinger.volume'), volume, () => ({ volume: Number(volume.value) }));
      const play = el('button', { textContent: t('op.stinger.test'), className: 'plain small', type: 'button' });
      play.onclick = () => void test(s, say);
      const del = el('button', { textContent: t('op.stinger.delete'), className: 'plain small', type: 'button' });
      del.onclick = () => {
        if (del.dataset.sure) return void api!.remove(s.id).then(take);
        del.dataset.sure = '1'; // a second press confirms
        del.textContent = t('op.stinger.sure');
      };
      row.append(play, del);
      if (s.missing) row.append(el('div', { textContent: t('op.stinger.missing') }));
      root.append(row);
    }
  }

  initStingerState();
  on('prefs', render);
  void api.list().then(take);
}
