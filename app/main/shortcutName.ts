/** A church name made safe to use as a Windows file name. Empty when nothing usable is left. */
export function shortcutName(church: string): string {
  const name = church.replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80).replace(/[. ]+$/, '');
  return /^(con|prn|aux|nul|com\d|lpt\d)$/i.test(name) ? '' : name;
}
