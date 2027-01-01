/**
 * Zero-asset procedural WebAudio synthesizer for crisp fantasy SFX.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  public muted = false;

  private ensure(): AudioContext | null {
    if (this.muted) return null;
    if (!this.ctx) {
      const AC =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AC) return null;
      this.ctx = new AC();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  public click(): void {
    this.tone(540, 400, 0.05, 'triangle', 0.055);
  }

  public coin(): void {
    this.tone(920, 1240, 0.08, 'sine', 0.08);
    setTimeout(() => this.tone(1380, 1560, 0.12, 'sine', 0.07), 55);
  }

  public buy(): void {
    this.tone(330, 540, 0.11, 'triangle', 0.09);
    setTimeout(() => this.tone(540, 660, 0.09, 'sine', 0.06), 60);
  }

  public horn(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const freq of [196, 293.66, 392]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 1.03, now + 0.55);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.055, now + 0.08);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.78);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 680;
      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.82);
    }
  }

  public spell(): void {
    this.tone(240, 640, 0.25, 'sine', 0.09);
    this.noiseBurst(0.22, 0.065);
  }

  public heal(): void {
    this.tone(587, 880, 0.16, 'sine', 0.05);
  }

  public deathBell(): void {
    this.tone(160, 105, 0.55, 'triangle', 0.11);
  }

  public lightning(): void {
    this.tone(190, 42, 0.3, 'sawtooth', 0.12);
    this.noiseBurst(0.2, 0.085);
  }

  public boom(): void {
    this.tone(140, 30, 0.36, 'triangle', 0.15);
    this.noiseBurst(0.28, 0.11);
  }

  public victory(): void {
    const notes = [523.25, 659.25, 783.99, 1046.5];
    notes.forEach((f, i) => {
      setTimeout(() => this.tone(f, f * 1.01, 0.28, 'triangle', 0.1), i * 115);
    });
  }

  public orderMove(): void {
    this.tone(320, 210, 0.08, 'triangle', 0.08);
    setTimeout(() => this.tone(640, 560, 0.05, 'sine', 0.04), 25);
  }

  public orderAttack(): void {
    this.tone(1180, 740, 0.11, 'sawtooth', 0.055);
    setTimeout(() => this.tone(1680, 1280, 0.09, 'triangle', 0.045), 30);
  }

  public orderSiege(): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    for (const freq of [185, 277.18]) {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, now);
      osc.frequency.linearRampToValueAtTime(freq * 0.96, now + 0.34);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.linearRampToValueAtTime(0.05, now + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
      const filter = ctx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.value = 620;
      osc.connect(filter).connect(gain).connect(ctx.destination);
      osc.start(now);
      osc.stop(now + 0.42);
    }
  }

  public orderAssist(): void {
    this.tone(523.25, 587.33, 0.09, 'sine', 0.07);
    setTimeout(() => this.tone(659.25, 783.99, 0.12, 'sine', 0.06), 55);
  }

  public orderRetreat(): void {
    this.tone(640, 520, 0.09, 'triangle', 0.075);
    setTimeout(() => this.tone(440, 340, 0.12, 'triangle', 0.065), 65);
  }

  public chargeGain(): void {
    this.tone(783.99, 987.77, 0.08, 'sine', 0.075);
    setTimeout(() => this.tone(1174.66, 1318.5, 0.09, 'sine', 0.07), 55);
    setTimeout(() => this.tone(1567.98, 1760, 0.16, 'sine', 0.065), 110);
  }

  public pauseCue(paused: boolean): void {
    if (paused) {
      this.tone(520, 340, 0.14, 'triangle', 0.07);
    } else {
      this.tone(360, 560, 0.14, 'triangle', 0.07);
    }
  }

  public roundBanner(): void {
    this.tone(110, 48, 0.28, 'triangle', 0.14);
    this.noiseBurst(0.14, 0.055);
    setTimeout(() => {
      this.tone(261.63, 268, 0.42, 'triangle', 0.075);
      this.tone(392.0, 400, 0.42, 'triangle', 0.065);
    }, 60);
  }

  public countdownTick(secondsLeft: number): void {
    if (secondsLeft > 3) {
      this.tone(660, 620, 0.08, 'triangle', 0.09);
      setTimeout(() => this.tone(880, 840, 0.05, 'sine', 0.045), 18);
    } else {
      const pitch = secondsLeft === 1 ? 1046.5 : secondsLeft === 2 ? 932.33 : 830.61;
      this.tone(150, 75, 0.14, 'triangle', 0.13);
      this.tone(pitch, pitch * 1.02, 0.18, 'triangle', 0.12);
    }
  }

  private tone(
    fromFreq: number,
    toFreq: number,
    dur: number,
    type: OscillatorType,
    volume: number,
  ): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(fromFreq, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, toFreq), now + dur);
    gain.gain.setValueAtTime(volume, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(gain).connect(ctx.destination);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  private noiseBurst(dur: number, volume: number): void {
    const ctx = this.ensure();
    if (!ctx) return;
    const bufferSize = Math.floor(ctx.sampleRate * dur);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    const gain = ctx.createGain();
    gain.gain.value = volume;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 950;
    src.connect(filter).connect(gain).connect(ctx.destination);
    src.start();
  }
}
