/** Which official file to download for each app. No Electron here, so it can be tested. */
export const APP_RELEASES = {
  concat: { name: 'Concat video editor', repo: 'jub0t/Concat', file: /windows-x86_64-setup\.exe$/i },
  artcraft: { name: 'ArtCraft Launcher', repo: 'storytold/craft-launcher', file: /windows-x64\.msi$/i },
} as const;
export type ReleaseId = keyof typeof APP_RELEASES;

export interface Asset { name: string; url: string; size: number; sha256: string }

/** Returns the Windows installer only if it is on the publisher's own release and has a checksum. */
export function pickAsset(id: ReleaseId, release: unknown): Asset | null {
  const { repo, file } = APP_RELEASES[id];
  const assets = (release as { assets?: unknown })?.assets;
  if (!Array.isArray(assets)) return null;
  for (const a of assets) {
    const name = String(a?.name ?? '');
    const url = String(a?.browser_download_url ?? '');
    const sha256 = /^sha256:([a-f0-9]{64})$/i.exec(String(a?.digest ?? ''))?.[1];
    if (!file.test(name) || /[\\/]/.test(name) || !sha256) continue;
    if (!url.toLowerCase().startsWith(`https://github.com/${repo}/releases/download/`.toLowerCase())) continue;
    return { name, url, size: Number(a.size) || 0, sha256: sha256.toLowerCase() };
  }
  return null;
}
