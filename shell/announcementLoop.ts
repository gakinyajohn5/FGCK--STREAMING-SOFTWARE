import type { SlideItem } from '../types';

export interface AnnouncementItem {
  id: string;
  title: string;
  body: string;
  /** Optional poster image (URL or data URL); shown instead of text when present. */
  imageUrl?: string;
}

export const MIN_ANNOUNCEMENT_SECONDS = 3;

/**
 * Clock-driven rotation: the item shown depends only on the wall clock, so the
 * projector, the stream and any stage display always agree without messaging.
 */
export class AnnouncementLoop {
  private items: AnnouncementItem[] = [];
  private startedAtMs = 0;
  private running = false;
  private seconds = 10;

  setItems(items: AnnouncementItem[]): void {
    this.items = items.map((item) => ({ ...item }));
  }

  setIntervalSeconds(seconds: number): void {
    this.seconds = Number.isFinite(seconds) ? Math.max(MIN_ANNOUNCEMENT_SECONDS, seconds) : this.seconds;
  }

  start(nowMs: number): void {
    this.startedAtMs = nowMs;
    this.running = true;
  }

  stop(): void {
    this.running = false;
  }

  isRunning(): boolean {
    return this.running && this.items.length > 0;
  }

  current(nowMs: number): AnnouncementItem | null {
    if (!this.isRunning()) return null;
    const elapsed = Math.max(0, nowMs - this.startedAtMs);
    return this.items[Math.floor(elapsed / (this.seconds * 1000)) % this.items.length];
  }
}

/** Text announcements as a normal slide, so the usual renderer can show them. */
export function announcementToSlide(item: AnnouncementItem): SlideItem {
  const lines = [item.title, ...item.body.split(/\r?\n/)].map((l) => l.trim()).filter(Boolean);
  return { id: `announcement-${item.id}`, kind: 'lyric', section: 'Announcement', lines };
}
