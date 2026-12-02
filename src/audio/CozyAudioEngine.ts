// Pentatonic frequencies (C4..C6) for gentle marimba/kalimba feedback mapped to block height
const PENTATONIC_HZ = [
  261.63, 293.66, 329.63, 392.0, 440.0,
  523.25, 587.33, 659.25, 783.99, 880.0,
  1046.5,
];

export class CozyAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private surfGain: GainNode | null = null;
  private rainGain: GainNode | null = null;
  private rainFilter: BiquadFilterNode | null = null;
  private muted = false;
  private initialized = false;
  private lastPluckTimeMs = 0;

  public isMuted(): boolean {
    return this.muted;
  }

  public unlockAndStart(): void {
    if (this.initialized) {
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    this.ctx = new AudioCtx();
    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.muted ? 0 : 0.7;
    this.masterGain.connect(this.ctx.destination);

    this.startOceanSurfLoop();
    this.startRainAmbienceLoop();
    this.initialized = true;
  }

  public toggleMute(): boolean {
    this.muted = !this.muted;
    if (!this.initialized && !this.muted) {
      this.unlockAndStart();
    }
    if (this.ctx && this.masterGain) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.7, this.ctx.currentTime, 0.08);
    }
    return this.muted;
  }

  private startOceanSurfLoop(): void {
    if (!this.ctx || !this.masterGain) return;

    // Generate 4 seconds of soft pink-tinted ocean surf noise
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 4;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0, b1 = 0, b2 = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.99765 * b0 + white * 0.099046;
      b1 = 0.963 * b1 + white * 0.2965164;
      b2 = 0.57 * b2 + white * 1.0526913;
      // Smooth loop crossfade envelope check avoided via steady stochastic pink noise
      data[i] = (b0 + b1 + b2 + white * 0.18) * 0.04;
    }

    const noiseSource = this.ctx.createBufferSource();
    noiseSource.buffer = buffer;
    noiseSource.loop = true;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.value = 420;
    filter.Q.value = 0.7;

    this.surfGain = this.ctx.createGain();
    this.surfGain.gain.value = 0.14;

    // Gentle wave swell LFO (7-second ocean breath cycle)
    const lfo = this.ctx.createOscillator();
    lfo.type = 'sine';
    lfo.frequency.value = 0.14;
    const lfoDepth = this.ctx.createGain();
    lfoDepth.gain.value = 0.065;
    const lfoFreqDepth = this.ctx.createGain();
    lfoFreqDepth.gain.value = 180;

    lfo.connect(lfoDepth);
    lfoDepth.connect(this.surfGain.gain);
    lfo.connect(lfoFreqDepth);
    lfoFreqDepth.connect(filter.frequency);

    noiseSource.connect(filter);
    filter.connect(this.surfGain);
    this.surfGain.connect(this.masterGain);

    noiseSource.start();
    lfo.start();
  }

  private startRainAmbienceLoop(): void {
    if (!this.ctx || !this.masterGain) return;
    const sampleRate = this.ctx.sampleRate;
    const length = sampleRate * 3;
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);

    let prev = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      prev = prev * 0.55 + white * 0.45;
      data[i] = prev * 0.06;
    }

    const src = this.ctx.createBufferSource();
    src.buffer = buffer;
    src.loop = true;

    this.rainFilter = this.ctx.createBiquadFilter();
    this.rainFilter.type = 'bandpass';
    this.rainFilter.frequency.value = 1150;
    this.rainFilter.Q.value = 0.65;

    this.rainGain = this.ctx.createGain();
    this.rainGain.gain.value = 0.0;

    src.connect(this.rainFilter);
    this.rainFilter.connect(this.rainGain);
    this.rainGain.connect(this.masterGain);
    src.start();
  }

  public setWeatherAmbience(rainIntensity: number, windStrength: number): void {
    if (!this.ctx || !this.rainGain || !this.rainFilter || this.muted) return;
    const targetGain = Math.max(0, Math.min(0.22, rainIntensity * 0.18 + Math.max(0, windStrength - 1.2) * 0.03));
    const targetFreq = 900 + rainIntensity * 550;
    this.rainGain.gain.setTargetAtTime(targetGain, this.ctx.currentTime, 0.35);
    this.rainFilter.frequency.setTargetAtTime(targetFreq, this.ctx.currentTime, 0.35);
  }

  public playDistantThunder(): void {
    if (this.muted || !this.initialized || !this.ctx || !this.masterGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(64, t);
    osc.frequency.exponentialRampToValueAtTime(34, t + 1.4);

    filter.type = 'lowpass';
    filter.frequency.value = 140;

    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.linearRampToValueAtTime(0.09, t + 0.18);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 1.6);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);
    osc.start(t);
    osc.stop(t + 1.65);
  }

  public playSculptNote(heightSteps: number, kind: 'land' | 'water' | 'smooth' = 'land'): void {
    if (this.muted) return;
    if (!this.initialized) this.unlockAndStart();
    if (!this.ctx || !this.masterGain) return;

    const nowMs = performance.now();
    if (nowMs - this.lastPluckTimeMs < 58) return;
    this.lastPluckTimeMs = nowMs;

    if (this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }

    const t = this.ctx.currentTime;
    const idx = Math.max(0, Math.min(PENTATONIC_HZ.length - 1, Math.floor((heightSteps - 14) / 3)));
    const baseFreq = PENTATONIC_HZ[idx];

    const osc = this.ctx.createOscillator();
    const env = this.ctx.createGain();

    if (kind === 'water') {
      // Soft liquid droplet upward pitch glide
      osc.type = 'sine';
      osc.frequency.setValueAtTime(baseFreq * 0.85, t);
      osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.35, t + 0.11);
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(0.11, t + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0008, t + 0.24);
    } else {
      // Warm wooden marimba pluck
      osc.type = kind === 'smooth' ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(baseFreq, t);
      env.gain.setValueAtTime(0.001, t);
      env.gain.linearRampToValueAtTime(kind === 'smooth' ? 0.075 : 0.11, t + 0.008);
      env.gain.exponentialRampToValueAtTime(0.0008, t + 0.19);
    }

    const warmFilter = this.ctx.createBiquadFilter();
    warmFilter.type = 'lowpass';
    warmFilter.frequency.value = 1600;

    osc.connect(warmFilter);
    warmFilter.connect(env);
    env.connect(this.masterGain);

    osc.start(t);
    osc.stop(t + 0.26);
  }

  public playPlacePropNote(isWaterProp = false): void {
    if (this.muted) return;
    if (!this.initialized) this.unlockAndStart();
    if (!this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();

    const t = this.ctx.currentTime;
    const notes = isWaterProp ? [392.0, 523.25] : [440.0, 587.33];
    notes.forEach((freq, i) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'triangle';
      const start = t + i * 0.055;
      osc.frequency.setValueAtTime(freq, start);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.095, start + 0.01);
      env.gain.exponentialRampToValueAtTime(0.0008, start + 0.22);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.24);
    });
  }

  public playMilestoneChime(): void {
    if (this.muted) return;
    if (!this.initialized) this.unlockAndStart();
    if (!this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();

    const t = this.ctx.currentTime;
    const arpeggio = [523.25, 659.25, 783.99, 1046.5];
    arpeggio.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'sine';
      const start = t + idx * 0.09;
      osc.frequency.setValueAtTime(freq, start);
      env.gain.setValueAtTime(0.001, start);
      env.gain.linearRampToValueAtTime(0.11, start + 0.015);
      env.gain.exponentialRampToValueAtTime(0.0008, start + 0.42);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.45);
    });
  }

  public playSleighBells(): void {
    if (this.muted || !this.initialized || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();

    const t = this.ctx.currentTime;
    // Soft distant crystalline sleigh-bell shimmer (4 gentle rhythmic shakes)
    const bellClusters = [1567.98, 1975.53, 2349.32, 2637.02];
    for (let shake = 0; shake < 4; shake++) {
      const baseT = t + shake * 0.24;
      bellClusters.forEach((freq, idx) => {
        if (!this.ctx || !this.masterGain) return;
        const osc = this.ctx.createOscillator();
        const env = this.ctx.createGain();
        osc.type = 'sine';
        const start = baseT + idx * 0.014;
        osc.frequency.setValueAtTime(freq * (1 + (shake % 2) * 0.015), start);
        env.gain.setValueAtTime(0.0005, start);
        env.gain.linearRampToValueAtTime(0.022, start + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0004, start + 0.19);
        osc.connect(env);
        env.connect(this.masterGain);
        osc.start(start);
        osc.stop(start + 0.21);
      });
    }
  }

  public playSpookyChime(): void {
    if (this.muted || !this.initialized || !this.ctx || !this.masterGain) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume();

    const t = this.ctx.currentTime;
    // Gentle mystical music-box celesta phrase when the Halloween witch flies overhead
    const notes = [659.25, 783.99, 932.33, 783.99];
    notes.forEach((freq, idx) => {
      if (!this.ctx || !this.masterGain) return;
      const osc = this.ctx.createOscillator();
      const env = this.ctx.createGain();
      osc.type = 'triangle';
      const start = t + idx * 0.16;
      osc.frequency.setValueAtTime(freq, start);
      env.gain.setValueAtTime(0.0005, start);
      env.gain.linearRampToValueAtTime(0.038, start + 0.012);
      env.gain.exponentialRampToValueAtTime(0.0005, start + 0.36);
      osc.connect(env);
      env.connect(this.masterGain);
      osc.start(start);
      osc.stop(start + 0.38);
    });
  }
}
