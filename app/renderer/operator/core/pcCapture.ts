/** Captures everything the computer plays (Windows loopback) and hands it to the main program. Nothing is played back. */
import { api } from './ctx';

export class PcCapture {
  private stream: MediaStream | null = null;
  private context: AudioContext | null = null;

  /** Returns a message for the volunteer if it could not start, otherwise null. */
  async start(ended: () => void): Promise<string | null> {
    this.stop();
    try {
      const armed = await api.pcAudioArm();
      if (!armed.ok) return armed.error;
      this.stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false } });
      const track = this.stream.getAudioTracks()[0];
      if (!track) { this.stop(); return 'The computer gave no sound. Check that a speaker or headphones are connected.'; }
      for (const v of this.stream.getVideoTracks()) v.enabled = false; // the picture is not used
      track.addEventListener('ended', ended);
      this.context = new AudioContext({ sampleRate: 48_000 });
      const source = this.context.createMediaStreamSource(new MediaStream([track]));
      const node = this.context.createScriptProcessor(2048, 2, 2);
      node.onaudioprocess = (e) => {
        const left = e.inputBuffer.getChannelData(0);
        const right = e.inputBuffer.numberOfChannels > 1 ? e.inputBuffer.getChannelData(1) : left;
        const pcm = new Int16Array(left.length * 2);
        for (let i = 0; i < left.length; i++) {
          pcm[i * 2] = Math.max(-1, Math.min(1, left[i]!)) * 32767;
          pcm[i * 2 + 1] = Math.max(-1, Math.min(1, right[i]!)) * 32767;
        }
        api.pcAudioData(pcm);
      };
      source.connect(node);
      node.connect(this.context.destination); // needed for the node to run; its output stays silent
      await this.context.resume();
      return null;
    } catch {
      this.stop();
      return 'Computer sound could not be captured.';
    }
  }

  stop(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    void this.context?.close().catch(() => undefined);
    this.context = null;
  }
}
