/** Opens a media file on its own, out of sight, to learn whether this computer can play it and how long it is. */
export class FileCheck {
  broken = false;
  duration = 0;
  private url = '';
  private el: HTMLMediaElement | null = null;

  look(url: string, kind: 'video' | 'audio'): void {
    if (url === this.url) return;
    this.close();
    this.url = url;
    if (!url) return;
    const el = document.createElement(kind);
    el.preload = 'metadata';
    el.muted = true;
    el.onloadedmetadata = () => {
      // A video in a format such as H.265 can open with sound only: no picture size means no picture.
      this.broken = kind === 'video' && (el as HTMLVideoElement).videoWidth === 0;
      this.duration = Number.isFinite(el.duration) ? el.duration : 0;
    };
    el.onerror = () => {
      this.broken = true;
    };
    this.el = el;
    el.src = url;
  }

  private close(): void {
    if (this.el) {
      this.el.onloadedmetadata = null;
      this.el.onerror = null;
      this.el.removeAttribute('src');
      this.el.load(); // lets go of the file
    }
    this.el = null;
    this.broken = false;
    this.duration = 0;
  }
}
