/**
 * Runs after the engine draws into a stage element:
 *  - shrinks long text until it fits its box (long Scripture slides),
 *  - keeps the scrolling message moving smoothly even though the stage is redrawn
 *    (animation position comes from the clock, so every window shows the same place).
 */
export function afterRender(stage: HTMLElement, nowMs: number): void {
  const layer = stage.querySelector<HTMLElement>('.fgck-text-layer');
  const lines = stage.querySelector<HTMLElement>('.fgck-lines');
  if (layer && lines) {
    const used = () => Array.from(layer.children).reduce((sum, c) => sum + (c as HTMLElement).offsetHeight + 8, 0);
    let fit = 1;
    lines.style.setProperty('--fit', '1');
    for (let i = 0; i < 20 && used() > layer.clientHeight * 0.92 && fit > 0.3; i++) {
      fit *= 0.93;
      lines.style.setProperty('--fit', fit.toFixed(3));
    }
  }
  stage.querySelectorAll<HTMLElement>('.fgck-ticker-bottom, .fgck-ticker-top').forEach((t) => {
    // Measure the words alone. scrollWidth also counts the starting indent, which left the bar empty for seconds.
    t.style.animation = 'none';
    t.style.textIndent = '0';
    t.style.right = 'auto';
    t.style.width = 'max-content';
    const width = t.offsetWidth || 400;
    t.style.animation = t.style.textIndent = t.style.right = t.style.width = '';
    const seconds = Math.max(12, (1280 + width) / 120);
    t.style.setProperty('--tw', `${width}px`);
    t.style.setProperty('--dur', `${seconds}s`);
    t.style.animationDelay = `-${((nowMs / 1000) % seconds).toFixed(2)}s`;
  });
}
