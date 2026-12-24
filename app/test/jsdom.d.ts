/** The part of jsdom the voice-to-card test uses (no @types/jsdom in this project). */
declare module 'jsdom' {
  export class JSDOM {
    constructor(html: string, options?: { url?: string; storageQuota?: number });
    window: Window & typeof globalThis;
  }
}
