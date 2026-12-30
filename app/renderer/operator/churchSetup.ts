import { CHURCH_PROFILE, SAVED_CHURCH } from '../../../config/churchProfile';

export function initChurchSetup(): void {
  const el = (id: string) => document.getElementById(id) as HTMLInputElement;
  const save = (window as unknown as { saveChurch?: (c: unknown) => Promise<boolean> }).saveChurch;
  let logo = SAVED_CHURCH.logo;
  if (!SAVED_CHURCH.needsSetup) {
    el('chName').value = CHURCH_PROFILE.churchName;
    el('chShort').value = CHURCH_PROFILE.shortName;
    el('chPlace').value = CHURCH_PROFILE.location;
  }
  el('chColour').value = CHURCH_PROFILE.brand?.accent ?? '#d4a017';
  const say = (m: string) => { el('chMsg').textContent = m; };
  el('chLogo').addEventListener('change', () => {
    const file = el('chLogo').files?.[0];
    if (!file) return;
    if (file.size > 1_000_000) { el('chLogo').value = ''; say('That picture is too big. Choose one under 1 MB.'); return; }
    const reader = new FileReader();
    reader.onload = () => { logo = String(reader.result); say('Logo chosen. Press Save.'); };
    reader.readAsDataURL(file);
  });
  el('chSave').addEventListener('click', async () => {
    const c = { churchName: el('chName').value, shortName: el('chShort').value, location: el('chPlace').value, logo, brand: { accent: el('chColour').value } };
    if (!c.churchName.trim() || !c.shortName.trim()) { say('Type the church name and short name.'); return; }
    const ok = await save?.(c).catch(() => false);
    say(ok ? 'Saved. Close the app and open it again to see the changes.' : 'Could not save. Try again.');
  });
  if (SAVED_CHURCH.needsSetup) {
    el('churchSetup').setAttribute('open', '');
    (document.getElementById('settingsDialog') as HTMLDialogElement).showModal();
  }
}
