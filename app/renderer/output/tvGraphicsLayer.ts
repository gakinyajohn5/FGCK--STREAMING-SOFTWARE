/** Puts the TV graphics page over the stage once the app says where it is. */
export function initTvGraphicsLayer(root: HTMLElement, channel: 'screen' | 'stream'): void {
  let frame: HTMLIFrameElement | null = null;
  (window as unknown as { dockOutput?: { onMessage(f: (m: { dock?: string; data?: { url?: unknown } }) => void): void } }).dockOutput?.onMessage((m) => {
    const url = m?.data?.url;
    if (frame || m?.dock !== 'tvGraphics' || typeof url !== 'string' || new URL(url).hostname !== '127.0.0.1') return; // only this computer
    frame = document.createElement('iframe');
    frame.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;border:0;background:transparent;pointer-events:none;z-index:50;color-scheme:normal';
    frame.src = `${url}?view=screen&out=${channel}`;
    root.append(frame);
    // The graphics page says how much of the screen its lower third covers, so the words can make room.
    const own = frame;
    window.addEventListener('message', (e: MessageEvent) => {
      const top = (e.data as { tvCover?: unknown } | null)?.tvCover;
      if (e.source !== own.contentWindow || (top !== null && !(typeof top === 'number' && top > 0 && top < 1))) return;
      window.dispatchEvent(new CustomEvent('tvg-cover', { detail: top }));
    });
  });
}
