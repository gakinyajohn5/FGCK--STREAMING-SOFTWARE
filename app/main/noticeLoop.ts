import { AnnouncementLoop, announcementToSlide } from '../../shell/announcementLoop';
import type { SlideItem } from '../../types';
import type { NoticeSettings } from '../shared/ipc';
import type { AppStore } from './store';

interface Snapshot {
  title: string;
  slides: SlideItem[];
  previewIndex: number;
  liveIndex: number;
}

/**
 * Runs the notices loop in the main process so it keeps going even if the control
 * window is busy. While it runs, the notices take the place of the slide list; stopping
 * puts the previous list and live slide back exactly as they were.
 */
export class NoticeController {
  private readonly loop = new AnnouncementLoop();
  private timer: ReturnType<typeof setInterval> | null = null;
  private snapshot: Snapshot | null = null;
  private lastIndex = -1;

  constructor(
    private readonly store: AppStore,
    private readonly onChange: () => void,
  ) {}

  isRunning(): boolean {
    return this.timer !== null;
  }

  start(settings: NoticeSettings): boolean {
    if (this.timer || settings.items.length === 0) return false;
    const state = this.store.getState();
    this.snapshot = { title: state.songTitle, slides: state.slides, previewIndex: state.previewIndex, liveIndex: state.liveIndex };
    this.loop.setItems(settings.items);
    this.loop.setIntervalSeconds(settings.intervalSeconds);
    this.store.dispatch({
      type: 'APP_REPLACE_ALL',
      title: 'Notices',
      slides: settings.items.map(announcementToSlide),
      previewIndex: 0,
      liveIndex: 0,
    });
    this.lastIndex = -1;
    this.loop.start(Date.now());
    this.timer = setInterval(() => this.tick(settings), 500);
    this.tick(settings);
    this.onChange();
    return true;
  }

  stop(): void {
    if (!this.timer) return;
    clearInterval(this.timer);
    this.timer = null;
    this.loop.stop();
    if (this.snapshot) {
      this.store.dispatch({ type: 'APP_REPLACE_ALL', ...this.snapshot });
      this.snapshot = null;
    }
    this.onChange();
  }

  private tick(settings: NoticeSettings): void {
    const current = this.loop.current(Date.now());
    if (!current) return;
    const index = settings.items.findIndex((i) => i.id === current.id);
    if (index >= 0 && index !== this.lastIndex) {
      this.lastIndex = index;
      this.store.dispatch({ type: 'TAKE_LIVE', index });
    }
  }
}
