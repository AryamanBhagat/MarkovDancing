/**
 * Sample-accurate Web Audio API metronome for Salsa 8-beat cycles.
 * Accents Beats 1 and 5, soft clicks on 2, 3, 6, 7, and rests on 4, 8.
 */
export class SalsaMetronome {
  private ctx: AudioContext | null = null;
  private muted = false;

  private ensureContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
      }
    }
    if (this.ctx && this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
    return this.ctx;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
  }

  triggerBeat(beatNumber1To8: number): void {
    if (this.muted) return;
    // Salsa On1 pauses on 4 and 8
    if (beatNumber1To8 === 4 || beatNumber1To8 === 8) return;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();

    const isAccent = beatNumber1To8 === 1 || beatNumber1To8 === 5;
    osc.type = "triangle";
    osc.frequency.setValueAtTime(isAccent ? 1100 : 720, now);

    gain.gain.setValueAtTime(isAccent ? 0.22 : 0.1, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.06);

    osc.connect(gain);
    gain.connect(ctx.destination);

    osc.start(now);
    osc.stop(now + 0.07);
  }
}
