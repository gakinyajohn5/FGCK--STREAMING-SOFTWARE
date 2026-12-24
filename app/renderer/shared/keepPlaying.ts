/**
 * Keeps an output's video/audio going. Without this a video that pauses, freezes or hits a passing read error
 * stays stopped until something else happens to redraw the screen.
 * To hold it on purpose set el.dataset.hold = '1'. Call the returned function before throwing the element away.
 */
const CHECK_MS = 2000;
const FROZEN_CHECKS = 4; // about 8 s without moving: reload the file
const MAX_RETRIES = 3;

export function keepPlaying(el: HTMLMediaElement, onDead: () => void): () => void {
  let stopped = false;
  let last = -1;
  let frozen = 0;
  let retries = 0;
  let retryTimer: ReturnType<typeof setTimeout> | null = null;
  const wanted = (): boolean => !stopped && el.dataset.hold !== '1' && !el.ended;
  const play = (): void => {
    if (wanted() && el.paused && !el.error) void el.play()?.catch(() => undefined);
  };
  const reload = (): void => {
    const at = el.currentTime;
    el.load();
    if (at > 0) el.addEventListener('loadedmetadata', () => { el.currentTime = at; }, { once: true });
    play();
  };
  el.onerror = () => {
    if (stopped || retryTimer) return;
    if (retries++ >= MAX_RETRIES) return onDead();
    retryTimer = setTimeout(() => { retryTimer = null; if (!stopped) reload(); }, 1000);
  };
  el.addEventListener('canplay', play);
  const timer = setInterval(() => {
    if (!wanted()) { frozen = 0; return; }
    play();
    frozen = el.currentTime === last ? frozen + 1 : 0;
    last = el.currentTime;
    if (frozen >= FROZEN_CHECKS && !el.error) { frozen = 0; reload(); }
  }, CHECK_MS);
  return () => {
    stopped = true;
    clearInterval(timer);
    if (retryTimer) clearTimeout(retryTimer);
    el.onerror = null;
    el.removeEventListener('canplay', play);
  };
}
