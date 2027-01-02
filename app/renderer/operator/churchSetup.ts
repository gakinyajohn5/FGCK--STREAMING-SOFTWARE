import { CHURCH_PROFILE, SAVED_CHURCH } from '../../../config/churchProfile';

/** Makes any picture small enough to save (at most 512 px on its longest side), keeping transparency. */
async function shrinkLogo(file: File): Promise<string> {
  const picture = await createImageBitmap(file);
  for (let side = 512; side >= 128; side /= 2) {
    const scale = Math.min(1, side / Math.max(picture.width, picture.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(picture.width * scale));
    canvas.height = Math.max(1, Math.round(picture.height * scale));
    canvas.getContext('2d')!.drawImage(picture, 0, 0, canvas.width, canvas.height);
    const url = canvas.toDataURL('image/png');
    if (url.length < 1_400_000) return url;
  }
  throw new Error('too big');
}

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
    if (file.size > 20_000_000) { el('chLogo').value = ''; say('That picture is too big. Choose one under 20 MB.'); return; }
    say('Preparing the logo...');
    void shrinkLogo(file).then((url) => { logo = url; say('Logo chosen. Press Save.'); }).catch(() => { el('chLogo').value = ''; say('That picture could not be opened. Choose a PNG or JPG.'); });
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
