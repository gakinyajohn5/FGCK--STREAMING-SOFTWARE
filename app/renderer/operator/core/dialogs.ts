/** Small helpers for the <dialog> windows. */
import { $ } from './ctx';

export function openDialog(id: string): void {
  const d = $<HTMLDialogElement>(id);
  if (!d.open) d.showModal();
}
export function closeDialog(id: string): void {
  const d = $<HTMLDialogElement>(id);
  if (d.open) d.close();
}

/** Asks for one line of text. Resolves with the text, or null if cancelled. */
export function askText(title: string, label: string, initial = ''): Promise<string | null> {
  const dlg = $<HTMLDialogElement>('nameDialog');
  const input = $<HTMLInputElement>('nameInput');
  $('nameTitle').textContent = title;
  $('nameLabel').textContent = label;
  input.value = initial;
  return new Promise((resolve) => {
    const form = $<HTMLFormElement>('nameForm');
    const finish = () => {
      form.removeEventListener('submit', onSubmit);
      dlg.removeEventListener('close', onClose);
    };
    const onSubmit = () => {
      finish();
      resolve(input.value.trim() || null);
    };
    const onClose = () => {
      finish();
      resolve(null);
    };
    form.addEventListener('submit', onSubmit);
    dlg.addEventListener('close', onClose);
    dlg.showModal();
    input.focus();
    input.select();
  });
}
