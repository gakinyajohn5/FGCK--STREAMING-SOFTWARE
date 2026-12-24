/**
 * Microphone level meter (Web Audio). It listens to the sound device chosen in Settings > Audio.
 * The program stores that device by its Windows name, so the browser input is matched by label.
 * The sound is only measured: it is never played back, recorded or sent anywhere, and the stream sound
 * (made by the video feeder in the main process) does not depend on this meter at all.
 */
export type MeterStatus = 'off' | 'nodevice' | 'opening' | 'live' | 'denied' | 'notfound' | 'failed';
export interface MeterReading {
  status: MeterStatus;
  /** peak level of the last moment in dB below full scale (0 = loudest), or null when there is no reading */
  db: number | null;
  /** 0..1 for drawing */
  level: number;
}

const FLOOR_DB = -60;

/** Lower case, no "(1234:abcd)" ids, no "Default - " prefix, no punctuation noise. */
export function normalizeLabel(s: string): string {
  return s
    .toLowerCase()
    .replace(/\([0-9a-f]{4}:[0-9a-f]{4}\)/g, '')
    .replace(/^(default|communications)\s*-\s*/, '')
    .replace(/[^a-z0-9()]+/g, ' ')
    .trim();
}

/** Picks the browser input that matches the Windows device name. Exported for the self-test. */
export function pickInput(name: string, inputs: { deviceId: string; label: string }[]): { deviceId: string; label: string } | null {
  const want = normalizeLabel(name);
  if (!want) return null;
  const real = inputs.filter((d) => d.deviceId !== 'default' && d.deviceId !== 'communications');
  const pool = real.length > 0 ? real : inputs;
  const exact = pool.find((d) => normalizeLabel(d.label) === want);
  if (exact) return exact;
  const loose = pool.find((d) => {
    const have = normalizeLabel(d.label);
    return have.length >= 4 && want.length >= 4 && (have.includes(want) || want.includes(have));
  });
  return loose ?? null;
}

export class MicMeter {
  private reading: MeterReading = { status: 'off', db: null, level: 0 };
  private stream: MediaStream | null = null;
  private ctx: AudioContext | null = null;
  private timer: number | null = null;
  private wanted: string | null = null;
  private generation = 0;
  private held = FLOOR_DB;

  constructor(private readonly onChange: (r: MeterReading) => void) {}

  get current(): MeterReading {
    return this.reading;
  }

  private set(r: MeterReading): void {
    this.reading = r;
    this.onChange(r);
  }

  /** Starts (or restarts) listening to `deviceName`; null means no sound device was chosen. */
  async start(deviceName: string | null): Promise<void> {
    if (this.wanted === deviceName && (this.stream || this.reading.status === 'opening')) return;
    this.stop(false);
    this.wanted = deviceName;
    const gen = ++this.generation;
    if (!deviceName) return this.set({ status: 'nodevice', db: null, level: 0 });
    this.set({ status: 'opening', db: null, level: 0 });
    try {
      const md = navigator.mediaDevices;
      let inputs = (await md.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      if (inputs.length > 0 && inputs.every((d) => !d.label)) {
        // Names are hidden until the window has had permission once.
        const probe = await md.getUserMedia({ audio: true });
        probe.getTracks().forEach((tr) => tr.stop());
        inputs = (await md.enumerateDevices()).filter((d) => d.kind === 'audioinput');
      }
      if (gen !== this.generation) return;
      const match = pickInput(deviceName, inputs);
      if (!match) return this.set({ status: 'notfound', db: null, level: 0 });
      const stream = await md.getUserMedia({
        audio: { deviceId: { exact: match.deviceId }, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      if (gen !== this.generation) {
        stream.getTracks().forEach((tr) => tr.stop());
        return;
      }
      this.stream = stream;
      const ac = new AudioContext();
      this.ctx = ac;
      const analyser = ac.createAnalyser();
      analyser.fftSize = 1024;
      ac.createMediaStreamSource(stream).connect(analyser); // not connected to the speakers: no echo, no feedback
      const buf = new Float32Array(analyser.fftSize);
      this.held = FLOOR_DB;
      this.timer = window.setInterval(() => {
        analyser.getFloatTimeDomainData(buf);
        let peak = 0;
        for (let i = 0; i < buf.length; i++) peak = Math.max(peak, Math.abs(buf[i]));
        const db = peak > 0 ? Math.max(FLOOR_DB, 20 * Math.log10(peak)) : FLOOR_DB;
        this.held = db > this.held ? db : Math.max(FLOOR_DB, this.held - 2.5); // quick up, gentle fall
        this.set({ status: 'live', db: this.held, level: (this.held - FLOOR_DB) / -FLOOR_DB });
      }, 60);
    } catch (err) {
      if (gen !== this.generation) return;
      const name = err instanceof DOMException ? err.name : '';
      this.set({ status: name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'failed', db: null, level: 0 });
    }
  }

  /** Stops listening and lets the sound device go. */
  stop(report = true): void {
    this.generation++;
    this.wanted = null;
    if (this.timer !== null) window.clearInterval(this.timer);
    this.timer = null;
    this.stream?.getTracks().forEach((tr) => tr.stop());
    this.stream = null;
    void this.ctx?.close().catch(() => undefined);
    this.ctx = null;
    if (report) this.set({ status: 'off', db: null, level: 0 });
  }
}
