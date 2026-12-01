import { synthesizeSamplerPads } from '../utils/demoAudio';
import type { DjDeckId, SamplerPadInfo } from '../types/music';

export interface DjDeckNodes {
  audio: HTMLAudioElement;
  source: MediaElementAudioSourceNode;
  eqLow: BiquadFilterNode;
  eqMid: BiquadFilterNode;
  eqHigh: BiquadFilterNode;
  colorFilter: BiquadFilterNode;
  channelGain: GainNode;
  crossfadeGain: GainNode;
  analyser: AnalyserNode;
}

export interface SamplerPadInternal extends SamplerPadInfo {
  buffer: AudioBuffer;
}

function encodeStereoWav(left: Float32Array, right: Float32Array, sampleRate: number): Blob {
  const length = left.length;
  const buffer = new ArrayBuffer(44 + length * 4);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + length * 4, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 2, true); // Stereo
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 4, true);
  view.setUint16(32, 4, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, length * 4, true);

  let offset = 44;
  for (let i = 0; i < length; i++) {
    const l = Math.max(-1, Math.min(1, left[i]));
    const r = Math.max(-1, Math.min(1, right[i]));
    view.setInt16(offset, l < 0 ? l * 0x8000 : l * 0x7fff, true);
    view.setInt16(offset + 2, r < 0 ? r * 0x8000 : r * 0x7fff, true);
    offset += 4;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

class DjukeboxAudioEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private masterLimiter: DynamicsCompressorNode | null = null;
  private masterAnalyser: AnalyserNode | null = null;

  // Player deck
  private playerAudio: HTMLAudioElement | null = null;
  private playerSource: MediaElementAudioSourceNode | null = null;
  private playerGain: GainNode | null = null;

  // DJ Decks
  private decks: Record<DjDeckId, DjDeckNodes | null> = { A: null, B: null };
  private crossfaderValue = 0; // -1 (A) to +1 (B)
  private crossfaderCurve: 'smooth' | 'cut' = 'smooth';
  private deckVolumes: Record<DjDeckId, number> = { A: 0.85, B: 0.85 };

  // Sampler
  private samplerGain: GainNode | null = null;
  private samplerPads: SamplerPadInternal[] = [];

  // Live Mix Recorder & Rolling Slice Capture
  private recorderNode: ScriptProcessorNode | null = null;
  private silentSink: GainNode | null = null;
  private isRecordingMix = false;
  private recordedLeft: Float32Array[] = [];
  private recordedRight: Float32Array[] = [];
  private rollingLeft: Float32Array[] = [];
  private rollingRight: Float32Array[] = [];
  private maxRollingSamples = 44100 * 3; // 3 seconds rolling capture

  // Reusable analysis buffers
  private freqBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(1024));
  private timeBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(2048));
  private deckLevelBuffer: Uint8Array<ArrayBuffer> = new Uint8Array(new ArrayBuffer(128));

  public ensureInitialized(): AudioContext {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        void this.ctx.resume();
      }
      return this.ctx;
    }

    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new AudioCtx();
    this.ctx = ctx;
    this.maxRollingSamples = ctx.sampleRate * 3;

    // Master chain
    this.masterGain = ctx.createGain();
    this.masterGain.gain.value = 0.9;

    this.masterLimiter = ctx.createDynamicsCompressor();
    this.masterLimiter.threshold.value = -2;
    this.masterLimiter.knee.value = 6;
    this.masterLimiter.ratio.value = 8;
    this.masterLimiter.attack.value = 0.003;
    this.masterLimiter.release.value = 0.15;

    this.masterAnalyser = ctx.createAnalyser();
    this.masterAnalyser.fftSize = 2048;
    this.masterAnalyser.smoothingTimeConstant = 0.78;
    this.freqBuffer = new Uint8Array(new ArrayBuffer(this.masterAnalyser.frequencyBinCount));
    this.timeBuffer = new Uint8Array(new ArrayBuffer(this.masterAnalyser.fftSize));

    this.masterGain.connect(this.masterLimiter);
    this.masterLimiter.connect(this.masterAnalyser);
    this.masterAnalyser.connect(ctx.destination);

    // Player deck
    const pAudio = new Audio();
    pAudio.crossOrigin = 'anonymous';
    pAudio.preload = 'auto';
    const pSource = ctx.createMediaElementSource(pAudio);
    const pGain = ctx.createGain();
    pGain.gain.value = 1.0;
    pSource.connect(pGain);
    pGain.connect(this.masterGain);
    this.playerAudio = pAudio;
    this.playerSource = pSource;
    this.playerGain = pGain;

    // DJ Decks A and B
    this.decks.A = this.createDjDeck(ctx);
    this.decks.B = this.createDjDeck(ctx);
    this.applyCrossfader();

    // Sampler bus & default pads
    this.samplerGain = ctx.createGain();
    this.samplerGain.gain.value = 0.9;
    this.samplerGain.connect(this.masterGain);

    const defaultPads = synthesizeSamplerPads(ctx);
    this.samplerPads = defaultPads.map((p) => ({
      id: p.id,
      name: p.name,
      shortcut: p.shortcut,
      isCustom: false,
      duration: p.buffer.duration,
      buffer: p.buffer,
    }));

    // Live stereo tap for rolling slice capture & mix recording
    const proc = ctx.createScriptProcessor(2048, 2, 2);
    const sink = ctx.createGain();
    sink.gain.value = 0;
    proc.onaudioprocess = (ev) => {
      const inL = ev.inputBuffer.getChannelData(0);
      const inR = ev.inputBuffer.numberOfChannels > 1 ? ev.inputBuffer.getChannelData(1) : inL;

      const copyL = new Float32Array(inL);
      const copyR = new Float32Array(inR);

      // Keep rolling 3-second buffer for instant live sampling
      this.rollingLeft.push(copyL);
      this.rollingRight.push(copyR);
      let totalRolling = 0;
      for (const chunk of this.rollingLeft) totalRolling += chunk.length;
      while (totalRolling > this.maxRollingSamples && this.rollingLeft.length > 1) {
        const removed = this.rollingLeft.shift();
        this.rollingRight.shift();
        if (removed) totalRolling -= removed.length;
      }

      if (this.isRecordingMix) {
        this.recordedLeft.push(copyL);
        this.recordedRight.push(copyR);
      }
    };
    this.masterLimiter.connect(proc);
    proc.connect(sink);
    sink.connect(ctx.destination);
    this.recorderNode = proc;
    this.silentSink = sink;

    return ctx;
  }

  private createDjDeck(ctx: AudioContext): DjDeckNodes {
    const audio = new Audio();
    audio.crossOrigin = 'anonymous';
    audio.preload = 'auto';

    const source = ctx.createMediaElementSource(audio);
    const eqLow = ctx.createBiquadFilter();
    eqLow.type = 'lowshelf';
    eqLow.frequency.value = 220;
    eqLow.gain.value = 0;

    const eqMid = ctx.createBiquadFilter();
    eqMid.type = 'peaking';
    eqMid.frequency.value = 1000;
    eqMid.Q.value = 0.9;
    eqMid.gain.value = 0;

    const eqHigh = ctx.createBiquadFilter();
    eqHigh.type = 'highshelf';
    eqHigh.frequency.value = 3500;
    eqHigh.gain.value = 0;

    const colorFilter = ctx.createBiquadFilter();
    colorFilter.type = 'allpass';
    colorFilter.frequency.value = 1000;
    colorFilter.Q.value = 1.2;

    const channelGain = ctx.createGain();
    channelGain.gain.value = 0.85;

    const crossfadeGain = ctx.createGain();
    crossfadeGain.gain.value = 0.707;

    const analyser = ctx.createAnalyser();
    analyser.fftSize = 256;
    analyser.smoothingTimeConstant = 0.7;

    source.connect(eqLow);
    eqLow.connect(eqMid);
    eqMid.connect(eqHigh);
    eqHigh.connect(colorFilter);
    colorFilter.connect(channelGain);
    channelGain.connect(crossfadeGain);
    crossfadeGain.connect(analyser);
    if (this.masterGain) {
      crossfadeGain.connect(this.masterGain);
    }

    return {
      audio,
      source,
      eqLow,
      eqMid,
      eqHigh,
      colorFilter,
      channelGain,
      crossfadeGain,
      analyser,
    };
  }

  public getPlayerAudio(): HTMLAudioElement | null {
    return this.playerAudio;
  }

  public getDeckAudio(deck: DjDeckId): HTMLAudioElement | null {
    return this.decks[deck]?.audio || null;
  }

  public getContext(): AudioContext | null {
    return this.ctx;
  }

  public isPlaying(): boolean {
    const pPlaying = Boolean(this.playerAudio && !this.playerAudio.paused && !this.playerAudio.ended);
    const aPlaying = Boolean(this.decks.A && !this.decks.A.audio.paused && !this.decks.A.audio.ended);
    const bPlaying = Boolean(this.decks.B && !this.decks.B.audio.paused && !this.decks.B.audio.ended);
    return pPlaying || aPlaying || bPlaying;
  }

  public setMasterVolume(vol: number): void {
    if (!this.masterGain || !this.ctx) return;
    this.masterGain.gain.setTargetAtTime(Math.max(0, Math.min(1.2, vol)), this.ctx.currentTime, 0.02);
  }

  public setAnalyserSmoothing(smoothing: number): void {
    if (!this.masterAnalyser) return;
    this.masterAnalyser.smoothingTimeConstant = Math.max(0.05, Math.min(0.96, smoothing));
  }

  public getAnalysisData(): { freq: Uint8Array; time: Uint8Array; rms: number; bass: number; mid: number; treble: number } {
    if (!this.masterAnalyser) {
      return {
        freq: this.freqBuffer,
        time: this.timeBuffer,
        rms: 0,
        bass: 0,
        mid: 0,
        treble: 0,
      };
    }

    this.masterAnalyser.getByteFrequencyData(this.freqBuffer);
    this.masterAnalyser.getByteTimeDomainData(this.timeBuffer);

    let sumSq = 0;
    for (let i = 0; i < this.timeBuffer.length; i += 2) {
      const v = (this.timeBuffer[i] - 128) / 128;
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / (this.timeBuffer.length / 2));

    let bassSum = 0;
    for (let i = 1; i <= 10; i++) bassSum += this.freqBuffer[i];
    const bass = bassSum / (10 * 255);

    let midSum = 0;
    for (let i = 11; i <= 80; i++) midSum += this.freqBuffer[i];
    const mid = midSum / (70 * 255);

    let trebleSum = 0;
    for (let i = 81; i <= 260; i++) trebleSum += this.freqBuffer[i];
    const treble = trebleSum / (180 * 255);

    return {
      freq: this.freqBuffer,
      time: this.timeBuffer,
      rms,
      bass,
      mid,
      treble,
    };
  }

  public getDeckLevel(deck: DjDeckId): number {
    const node = this.decks[deck];
    if (!node) return 0;
    node.analyser.getByteFrequencyData(this.deckLevelBuffer);
    let sum = 0;
    for (let i = 0; i < 32; i++) sum += this.deckLevelBuffer[i];
    return sum / (32 * 255);
  }

  public setDeckEq(deck: DjDeckId, band: 'low' | 'mid' | 'high', db: number): void {
    const node = this.decks[deck];
    if (!node || !this.ctx) return;
    const clamped = Math.max(-26, Math.min(12, db));
    const target = band === 'low' ? node.eqLow : band === 'mid' ? node.eqMid : node.eqHigh;
    target.gain.setTargetAtTime(clamped, this.ctx.currentTime, 0.02);
  }

  public setDeckColorFilter(deck: DjDeckId, value: number): void {
    // value: -1 (LPF 220Hz) .. 0 (bypass) .. +1 (HPF 6kHz)
    const node = this.decks[deck];
    if (!node || !this.ctx) return;
    const now = this.ctx.currentTime;
    if (Math.abs(value) < 0.04) {
      node.colorFilter.type = 'allpass';
      node.colorFilter.Q.setTargetAtTime(0.7, now, 0.02);
    } else if (value < 0) {
      node.colorFilter.type = 'lowpass';
      const norm = 1 + value; // 0 .. 1
      const freq = 220 * Math.pow(90, norm);
      node.colorFilter.frequency.setTargetAtTime(freq, now, 0.02);
      node.colorFilter.Q.setTargetAtTime(2.4, now, 0.02);
    } else {
      node.colorFilter.type = 'highpass';
      const freq = 80 * Math.pow(90, value);
      node.colorFilter.frequency.setTargetAtTime(freq, now, 0.02);
      node.colorFilter.Q.setTargetAtTime(2.4, now, 0.02);
    }
  }

  public setDeckVolume(deck: DjDeckId, vol: number): void {
    this.deckVolumes[deck] = Math.max(0, Math.min(1.2, vol));
    const node = this.decks[deck];
    if (!node || !this.ctx) return;
    node.channelGain.gain.setTargetAtTime(this.deckVolumes[deck], this.ctx.currentTime, 0.02);
  }

  public setCrossfader(value: number, curve?: 'smooth' | 'cut'): void {
    this.crossfaderValue = Math.max(-1, Math.min(1, value));
    if (curve) this.crossfaderCurve = curve;
    this.applyCrossfader();
  }

  private applyCrossfader(): void {
    if (!this.ctx || !this.decks.A || !this.decks.B) return;
    const x = (this.crossfaderValue + 1) * 0.5; // 0 (A) .. 1 (B)
    let gainA: number;
    let gainB: number;

    if (this.crossfaderCurve === 'cut') {
      // Sharp scratch curve
      gainA = x < 0.9 ? Math.min(1, (1 - x) * 4) : (1 - x) * 10;
      gainB = x > 0.1 ? Math.min(1, x * 4) : x * 10;
    } else {
      // Equal-power sinusoidal curve
      gainA = Math.cos(x * Math.PI * 0.5);
      gainB = Math.sin(x * Math.PI * 0.5);
    }

    const now = this.ctx.currentTime;
    this.decks.A.crossfadeGain.gain.setTargetAtTime(gainA, now, 0.015);
    this.decks.B.crossfadeGain.gain.setTargetAtTime(gainB, now, 0.015);
  }

  // Sampler API
  public getSamplerPads(): SamplerPadInfo[] {
    return this.samplerPads.map(({ id, name, shortcut, isCustom, duration }) => ({
      id,
      name,
      shortcut,
      isCustom,
      duration,
    }));
  }

  public triggerSamplerPad(padId: string, volume = 0.9): void {
    const ctx = this.ensureInitialized();
    if (!this.samplerGain) return;
    const pad = this.samplerPads.find((p) => p.id === padId);
    if (!pad) return;
    const src = ctx.createBufferSource();
    src.buffer = pad.buffer;
    const g = ctx.createGain();
    g.gain.value = volume;
    src.connect(g);
    g.connect(this.samplerGain);
    src.start();
  }

  public setSamplerVolume(vol: number): void {
    if (!this.samplerGain || !this.ctx) return;
    this.samplerGain.gain.setTargetAtTime(Math.max(0, Math.min(1.2, vol)), this.ctx.currentTime, 0.02);
  }

  public captureRollingSliceToPad(padId: string, seconds = 1.5): SamplerPadInfo | null {
    const ctx = this.ensureInitialized();
    const padIdx = this.samplerPads.findIndex((p) => p.id === padId);
    if (padIdx === -1 || this.rollingLeft.length === 0) return null;

    const targetSamples = Math.min(
      Math.floor(ctx.sampleRate * seconds),
      this.rollingLeft.reduce((acc, c) => acc + c.length, 0),
    );
    if (targetSamples < 512) return null;

    const buf = ctx.createBuffer(2, targetSamples, ctx.sampleRate);
    const outL = buf.getChannelData(0);
    const outR = buf.getChannelData(1);

    // Copy from the tail of rollingLeft/Right
    let writePos = targetSamples;
    for (let c = this.rollingLeft.length - 1; c >= 0 && writePos > 0; c--) {
      const chunkL = this.rollingLeft[c];
      const chunkR = this.rollingRight[c];
      const take = Math.min(chunkL.length, writePos);
      const srcStart = chunkL.length - take;
      writePos -= take;
      for (let i = 0; i < take; i++) {
        outL[writePos + i] = chunkL[srcStart + i];
        outR[writePos + i] = chunkR[srcStart + i];
      }
    }

    // Apply tiny 15ms click-free fade-in & fade-out
    const fadeSamples = Math.min(Math.floor(ctx.sampleRate * 0.015), Math.floor(targetSamples / 4));
    for (let i = 0; i < fadeSamples; i++) {
      const w = i / fadeSamples;
      outL[i] *= w;
      outR[i] *= w;
      outL[targetSamples - 1 - i] *= w;
      outR[targetSamples - 1 - i] *= w;
    }

    this.samplerPads[padIdx] = {
      ...this.samplerPads[padIdx],
      name: `Loop Slice ${padIdx + 1}`,
      isCustom: true,
      duration: buf.duration,
      buffer: buf,
    };

    const { id, name, shortcut, isCustom, duration } = this.samplerPads[padIdx];
    return { id, name, shortcut, isCustom, duration };
  }

  public async loadCustomSampleToPad(padId: string, file: File): Promise<SamplerPadInfo | null> {
    const ctx = this.ensureInitialized();
    const padIdx = this.samplerPads.findIndex((p) => p.id === padId);
    if (padIdx === -1) return null;
    try {
      const arr = await file.arrayBuffer();
      const buf = await ctx.decodeAudioData(arr);
      const cleanName = file.name.replace(/\.[^/.]+$/, '').slice(0, 16);
      this.samplerPads[padIdx] = {
        ...this.samplerPads[padIdx],
        name: cleanName || `Sample ${padIdx + 1}`,
        isCustom: true,
        duration: buf.duration,
        buffer: buf,
      };
      const { id, name, shortcut, isCustom, duration } = this.samplerPads[padIdx];
      return { id, name, shortcut, isCustom, duration };
    } catch {
      return null;
    }
  }

  // Mix Recording
  public startMixRecording(): void {
    this.ensureInitialized();
    this.recordedLeft = [];
    this.recordedRight = [];
    this.isRecordingMix = true;
  }

  public stopMixRecording(): Blob | null {
    this.isRecordingMix = false;
    if (!this.ctx || this.recordedLeft.length === 0) return null;

    let totalLen = 0;
    for (const chunk of this.recordedLeft) totalLen += chunk.length;
    if (totalLen === 0) return null;

    const mergedL = new Float32Array(totalLen);
    const mergedR = new Float32Array(totalLen);
    let offset = 0;
    for (let i = 0; i < this.recordedLeft.length; i++) {
      mergedL.set(this.recordedLeft[i], offset);
      mergedR.set(this.recordedRight[i], offset);
      offset += this.recordedLeft[i].length;
    }
    this.recordedLeft = [];
    this.recordedRight = [];

    return encodeStereoWav(mergedL, mergedR, this.ctx.sampleRate);
  }
}

export const audioEngine = new DjukeboxAudioEngine();
