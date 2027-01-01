/** Where the live stream can be sent. Pure data and checks, used by the app and its screens. */
export const PLATFORM_IDS = ['youtube', 'facebook', 'tiktok', 'custom'] as const;
export type PlatformId = (typeof PLATFORM_IDS)[number];

export const PLATFORMS: Record<PlatformId, { name: string; fixed: string | null; plainAllowed: boolean }> = {
  youtube: { name: 'YouTube', fixed: 'rtmps://a.rtmps.youtube.com:443/live2', plainAllowed: false },
  facebook: { name: 'Facebook', fixed: 'rtmps://live-api-s.facebook.com:443/rtmp/', plainAllowed: false },
  tiktok: { name: 'TikTok', fixed: null, plainAllowed: true },
  custom: { name: 'Custom', fixed: null, plainAllowed: true },
};

export interface Destination {
  id: PlatformId;
  server: string;
  key: string;
}

export const validServer = (id: PlatformId, server: string): boolean =>
  (PLATFORMS[id].plainAllowed ? /^rtmps?:\/\/\S+$/i : /^rtmps:\/\/\S+$/i).test(server.trim());

/** Video 2500k plus sound 128k, for each platform. */
export const uploadMbps = (platforms: number): number => Math.round(platforms * 2.63 * 10) / 10;
