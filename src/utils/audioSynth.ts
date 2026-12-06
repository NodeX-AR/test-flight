import type { CrashCause } from '../flight/types';

class FlightAudioSynth {
  private ctx: AudioContext | null = null;
  private noiseNode: AudioNode | null = null;
  private filterNode: BiquadFilterNode | null = null;
  private gainNode: GainNode | null = null;
  private rollNode: AudioNode | null = null;
  private rollFilter: BiquadFilterNode | null = null;
  private rollGain: GainNode | null = null;
  private muted = false;
  private running = false;
  private lastPullUpMs = 0;
  private lastFlybyMs = 0;
  private radioCarrier: {
    src: AudioBufferSourceNode;
    humOsc: OscillatorNode;
    gain: GainNode;
    isMilitaryUhf: boolean;
  } | null = null;

  private ensureContext(): AudioContext | null {
    if (typeof window === 'undefined') return null;
    if (!this.ctx) {
      const Ctx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!Ctx) return null;
      this.ctx = new Ctx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  private createNoiseBuffer(ctx: AudioContext, durationSec = 2, brownian = true): AudioBuffer {
    const bufferSize = Math.floor(ctx.sampleRate * durationSec);
    const buffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let lastOut = 0;
    for (let i = 0; i < bufferSize; i++) {
      const white = Math.random() * 2 - 1;
      if (brownian) {
        data[i] = ((lastOut + 0.04 * white) / 1.04) * 2.4;
        lastOut = data[i] / 2.4;
      } else {
        data[i] = white;
      }
    }
    return buffer;
  }

  public startTurbine(): void {
    const ctx = this.ensureContext();
    if (!ctx || this.running) return;

    const buffer = this.createNoiseBuffer(ctx, 2, true);
    const src = ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 320;
    filter.Q.value = 1.4;

    const gain = ctx.createGain();
    gain.gain.value = this.muted ? 0 : 0.045;

    src.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    src.start();

    this.noiseNode = src;
    this.filterNode = filter;
    this.gainNode = gain;
    this.running = true;

    // Runway rollout / landing gear rumble loop
    const rollSrc = ctx.createBufferSource();
    rollSrc.buffer = this.createNoiseBuffer(ctx, 2, true);
    rollSrc.loop = true;

    const rFilter = ctx.createBiquadFilter();
    rFilter.type = 'bandpass';
    rFilter.frequency.value = 90;
    rFilter.Q.value = 0.9;

    const rGain = ctx.createGain();
    rGain.gain.value = 0;

    rollSrc.connect(rFilter);
    rFilter.connect(rGain);
    rGain.connect(ctx.destination);
    rollSrc.start();

    this.rollNode = rollSrc;
    this.rollFilter = rFilter;
    this.rollGain = rGain;
  }

  public updateTurbine(speedNorm: number, afterburnerActive: boolean, paused: boolean): void {
    if (!this.ctx || !this.filterNode || !this.gainNode) return;
    const now = this.ctx.currentTime;
    if (paused || this.muted) {
      this.gainNode.gain.setTargetAtTime(0, now, 0.06);
      if (this.rollGain) this.rollGain.gain.setTargetAtTime(0, now, 0.04);
      return;
    }
    const targetFreq = 210 + speedNorm * 620 + (afterburnerActive ? 460 : 0);
    const targetGain = 0.025 + speedNorm * 0.048 + (afterburnerActive ? 0.038 : 0);
    this.filterNode.frequency.setTargetAtTime(targetFreq, now, 0.08);
    this.gainNode.gain.setTargetAtTime(targetGain, now, 0.08);
  }

  public updateRolloutRumble(speedKnots: number, onGround: boolean, paused: boolean): void {
    if (!this.ctx || !this.rollFilter || !this.rollGain) return;
    const now = this.ctx.currentTime;
    if (paused || this.muted || !onGround || speedKnots < 6) {
      this.rollGain.gain.setTargetAtTime(0, now, 0.05);
      return;
    }
    const norm = Math.min(1, speedKnots / 150);
    this.rollFilter.frequency.setTargetAtTime(75 + norm * 165, now, 0.06);
    this.rollGain.gain.setTargetAtTime(0.018 + norm * 0.075, now, 0.06);
  }

  public stopTurbine(): void {
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
    if (this.rollGain && this.ctx) {
      this.rollGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
  }

  public setMuted(muted: boolean): void {
    this.muted = muted;
    if (this.gainNode && this.ctx) {
      this.gainNode.gain.setTargetAtTime(muted ? 0 : 0.04, this.ctx.currentTime, 0.05);
    }
    if (muted && this.rollGain && this.ctx) {
      this.rollGain.gain.setTargetAtTime(0, this.ctx.currentTime, 0.04);
    }
    if (muted) {
      this.stopRadioCarrier(true);
    }
  }

  public playAfterburnerKick(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(118, now);
    osc.frequency.exponentialRampToValueAtTime(52, now + 0.36);

    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 280;

    gain.gain.setValueAtTime(0.11, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.38);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.4);
  }

  public playSwitchClick(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(1450, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.028);

    gain.gain.setValueAtTime(0.06, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.032);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.035);
  }

  public playGearCycle(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, now);
    osc.frequency.linearRampToValueAtTime(220, now + 0.35);

    gain.gain.setValueAtTime(0.055, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.46);
  }

  public playTouchdownChirp(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 0.22, false);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(2200, now);
    bp.frequency.exponentialRampToValueAtTime(900, now + 0.16);
    bp.Q.value = 3.2;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.12, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.2);
  }

  public playFlybyPass(intensity: number, panStereo: number): void {
    if (this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastFlybyMs < 650) return;
    this.lastFlybyMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 0.9, false);

    // Doppler frequency sweep + stereo surround panning across L/R ears
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.Q.value = 1.6;
    bp.frequency.setValueAtTime(980, now);
    bp.frequency.exponentialRampToValueAtTime(210, now + 0.65);

    const gain = ctx.createGain();
    const peak = Math.min(0.24, Math.max(0.04, intensity * 0.24));
    gain.gain.setValueAtTime(0.005, now);
    gain.gain.exponentialRampToValueAtTime(peak, now + 0.12);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.72);

    src.connect(bp);
    bp.connect(gain);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.setValueAtTime(Math.max(-1, Math.min(1, panStereo)), now);
      gain.connect(panner);
      panner.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }

    src.start(now);
    src.stop(now + 0.75);
  }

  public playPullUpAlarm(): void {
    if (this.muted) return;
    const nowMs = performance.now();
    if (nowMs - this.lastPullUpMs < 1300) return;
    this.lastPullUpMs = nowMs;

    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.17;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(880, start);
      osc.frequency.setValueAtTime(660, start + 0.08);
      gain.gain.setValueAtTime(0.075, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.14);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.15);
    }
  }

  public playRadioSquelch(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 0.14, false);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 1850;
    bp.Q.value = 2.4;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.12);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 0.13);
  }

  public startRadioCarrier(isMilitaryUhf = false): void {
    if (this.muted) return;
    this.stopRadioCarrier(true);
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    // PTT key-up mic click + opening squelch burst
    const pttOsc = ctx.createOscillator();
    const pttGain = ctx.createGain();
    pttOsc.type = 'square';
    pttOsc.frequency.setValueAtTime(isMilitaryUhf ? 1920 : 1480, now);
    pttOsc.frequency.exponentialRampToValueAtTime(380, now + 0.022);
    pttGain.gain.setValueAtTime(0.036, now);
    pttGain.gain.exponentialRampToValueAtTime(0.001, now + 0.026);
    pttOsc.connect(pttGain);
    pttGain.connect(ctx.destination);
    pttOsc.start(now);
    pttOsc.stop(now + 0.03);

    this.playRadioSquelch();

    // Continuous filtered VHF/UHF static bed + 400Hz avionics carrier hum
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 2.0, false);
    src.loop = true;

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = isMilitaryUhf ? 1550 : 1250;
    bp.Q.value = 1.3;

    const staticGain = ctx.createGain();
    staticGain.gain.setValueAtTime(0.001, now);
    staticGain.gain.linearRampToValueAtTime(isMilitaryUhf ? 0.016 : 0.012, now + 0.06);

    const humOsc = ctx.createOscillator();
    humOsc.type = 'sine';
    humOsc.frequency.value = isMilitaryUhf ? 360 : 400;
    const humGain = ctx.createGain();
    humGain.gain.value = isMilitaryUhf ? 0.0045 : 0.003;

    src.connect(bp);
    bp.connect(staticGain);
    staticGain.connect(ctx.destination);

    humOsc.connect(humGain);
    humGain.connect(staticGain);

    src.start(now);
    humOsc.start(now);

    this.radioCarrier = {
      src,
      humOsc,
      gain: staticGain,
      isMilitaryUhf,
    };
  }

  public stopRadioCarrier(silent = false): void {
    const carrier = this.radioCarrier;
    this.radioCarrier = null;
    const ctx = this.ctx;

    if (carrier && ctx) {
      const now = ctx.currentTime;
      try {
        carrier.gain.gain.cancelScheduledValues(now);
        carrier.gain.gain.setTargetAtTime(0.0001, now, 0.02);
        carrier.src.stop(now + 0.08);
        carrier.humOsc.stop(now + 0.08);
      } catch {
        // already stopped
      }
    }

    if (silent || this.muted || !ctx) return;

    const now = ctx.currentTime;
    // Closing UHF roger beep / VHF MDC-1200 end-of-transmission tone
    const beep = ctx.createOscillator();
    const bGain = ctx.createGain();
    beep.type = 'sine';
    if (carrier?.isMilitaryUhf) {
      beep.frequency.setValueAtTime(1960, now);
      beep.frequency.setValueAtTime(2240, now + 0.032);
    } else {
      beep.frequency.setValueAtTime(1680, now);
    }
    bGain.gain.setValueAtTime(0.028, now);
    bGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);
    beep.connect(bGain);
    bGain.connect(ctx.destination);
    beep.start(now);
    beep.stop(now + 0.08);

    // Tail squelch hiss
    const tail = ctx.createBufferSource();
    tail.buffer = this.createNoiseBuffer(ctx, 0.09, false);
    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.value = 2150;
    bp.Q.value = 2.6;
    const tGain = ctx.createGain();
    tGain.gain.setValueAtTime(0.032, now + 0.03);
    tGain.gain.exponentialRampToValueAtTime(0.001, now + 0.11);
    tail.connect(bp);
    bp.connect(tGain);
    tGain.connect(ctx.destination);
    tail.start(now + 0.03);
    tail.stop(now + 0.12);
  }

  public playWaterCrashRoar(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 2.2, false);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1400, now);
    bp.frequency.exponentialRampToValueAtTime(180, now + 1.8);
    bp.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.32, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 2.0);

    src.connect(bp);
    bp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now);
    src.stop(now + 2.1);
  }

  public playGearCollapseCrunch(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    // Metallic snap + scrape
    const osc = ctx.createOscillator();
    const oscGain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(340, now);
    osc.frequency.exponentialRampToValueAtTime(65, now + 0.32);
    oscGain.gain.setValueAtTime(0.2, now);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc.connect(oscGain);
    oscGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.36);

    // Asphalt skid hiss
    const skid = ctx.createBufferSource();
    skid.buffer = this.createNoiseBuffer(ctx, 1.3, false);
    const hp = ctx.createBiquadFilter();
    hp.type = 'bandpass';
    hp.frequency.setValueAtTime(1750, now);
    hp.frequency.exponentialRampToValueAtTime(420, now + 1.1);
    const sGain = ctx.createGain();
    sGain.gain.setValueAtTime(0.16, now + 0.05);
    sGain.gain.exponentialRampToValueAtTime(0.001, now + 1.2);
    skid.connect(hp);
    hp.connect(sGain);
    sGain.connect(ctx.destination);
    skid.start(now);
    skid.stop(now + 1.25);
  }

  public playEltBeacon(): void {
    if (this.muted) return;
    const ctx = this.ensureContext();
    if (!ctx) return;

    const now = ctx.currentTime;
    for (let i = 0; i < 2; i++) {
      const start = now + i * 0.45;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(1215, start);
      osc.frequency.linearRampToValueAtTime(980, start + 0.16);
      gain.gain.setValueAtTime(0.035, start);
      gain.gain.exponentialRampToValueAtTime(0.001, start + 0.18);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.2);
    }
  }

  public playCrashExplosion(cause?: CrashCause): void {
    if (this.muted) return;
    if (cause === 'water-impact') {
      this.playWaterCrashRoar();
      return;
    }

    const ctx = this.ensureContext();
    if (!ctx) return;

    if (cause === 'hard-landing') {
      this.playGearCollapseCrunch();
    }

    const now = ctx.currentTime;
    const delay = cause === 'hard-landing' ? 0.42 : 0;

    // Primary blast shockwave + sub rumble
    const src = ctx.createBufferSource();
    src.buffer = this.createNoiseBuffer(ctx, 2.0, true);

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(cause === 'over-g' ? 1100 : 820, now + delay);
    lp.frequency.exponentialRampToValueAtTime(58, now + delay + 1.65);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.32, now + delay);
    gain.gain.exponentialRampToValueAtTime(0.001, now + delay + 1.8);

    src.connect(lp);
    lp.connect(gain);
    gain.connect(ctx.destination);
    src.start(now + delay);
    src.stop(now + delay + 1.85);

    // Metallic breakup crack
    const crack = ctx.createOscillator();
    const cGain = ctx.createGain();
    crack.type = 'square';
    crack.frequency.setValueAtTime(220, now);
    crack.frequency.exponentialRampToValueAtTime(38, now + 0.25);
    cGain.gain.setValueAtTime(0.14, now);
    cGain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
    crack.connect(cGain);
    cGain.connect(ctx.destination);
    crack.start(now);
    crack.stop(now + 0.3);
  }

  public dispose(): void {
    this.stopRadioCarrier(true);
    if (this.noiseNode && 'stop' in this.noiseNode) {
      try {
        (this.noiseNode as AudioBufferSourceNode).stop();
      } catch {
        // already stopped
      }
    }
    if (this.rollNode && 'stop' in this.rollNode) {
      try {
        (this.rollNode as AudioBufferSourceNode).stop();
      } catch {
        // already stopped
      }
    }
    this.running = false;
  }
}

export const flightAudio = new FlightAudioSynth();
