import type { Track, VisualizerPreset } from '../types/music';
import { extractWaveformPeaks, parseLrcLyrics } from './audioMetadata';

function encodeWavFromFloat32(samples: Float32Array, sampleRate: number): Blob {
  const buffer = new ArrayBuffer(44 + samples.length * 2);
  const view = new DataView(buffer);

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, samples.length * 2, true);

  let offset = 44;
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buffer], { type: 'audio/wav' });
}

function createGeometricCoverSvg(
  title: string,
  accentA: string,
  accentB: string,
  motif: 'rings' | 'waves' | 'grid',
): string {
  let shapes = '';
  if (motif === 'rings') {
    for (let i = 1; i <= 7; i++) {
      shapes += `<circle cx="300" cy="300" r="${i * 34}" fill="none" stroke="${i % 2 === 0 ? accentA : accentB}" stroke-width="${i === 4 ? 3 : 1.5}" opacity="${0.9 - i * 0.08}"/>`;
    }
  } else if (motif === 'waves') {
    for (let i = 0; i < 12; i++) {
      const y = 130 + i * 32;
      shapes += `<path d="M 40 ${y} Q 170 ${y - 45} 300 ${y} T 560 ${y}" fill="none" stroke="${i % 2 === 0 ? accentA : accentB}" stroke-width="2.2" opacity="${0.85 - i * 0.04}"/>`;
    }
  } else {
    for (let i = 0; i < 8; i++) {
      const size = 60 + i * 52;
      const offset = (600 - size) / 2;
      shapes += `<rect x="${offset}" y="${offset}" width="${size}" height="${size}" rx="12" transform="rotate(${i * 7} 300 300)" fill="none" stroke="${i % 2 === 0 ? accentA : accentB}" stroke-width="2" opacity="${0.85 - i * 0.07}"/>`;
    }
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="600" height="600" viewBox="0 0 600 600">
    <defs>
      <linearGradient id="bg" x1="0%" y1="0%" x2="100%" y2="100%">
        <stop offset="0%" stop-color="#111319"/>
        <stop offset="100%" stop-color="#1E222E"/>
      </linearGradient>
    </defs>
    <rect width="600" height="600" fill="url(#bg)"/>
    ${shapes}
    <text x="42" y="546" fill="#F4F4F6" font-family="sans-serif" font-size="22" font-weight="600" opacity="0.88">${title}</text>
  </svg>`;

  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

function synthesizeGrooveTrack(
  bpm: number,
  durationSec: number,
  rootHz: number,
  progression: number[],
  style: 'house' | 'downtempo' | 'techno',
): { blob: Blob; peaks: number[] } {
  const sampleRate = 22050;
  const totalSamples = Math.floor(sampleRate * durationSec);
  const samples = new Float32Array(totalSamples);
  const beatSec = 60 / bpm;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / sampleRate;
    const beatPos = t / beatSec;
    const beatPhase = beatPos - Math.floor(beatPos);
    const barIdx = Math.floor(beatPos / 4) % progression.length;
    const chordSemi = progression[barIdx];
    const bassFreq = rootHz * Math.pow(2, chordSemi / 12);

    // Kick drum
    let kick = 0;
    const kickTrig =
      style === 'downtempo'
        ? beatPos % 4 < 0.5 || (beatPos % 4 >= 1.5 && beatPos % 4 < 2.0) || (beatPos % 4 >= 2.5 && beatPos % 4 < 3.0)
        : true;
    if (kickTrig) {
      const kPhase = style === 'downtempo' ? (beatPos % 0.5) * beatSec * 2 : beatPhase * beatSec;
      const kEnv = Math.exp(-kPhase * 16);
      const kFreq = 46 + 115 * Math.exp(-kPhase * 34);
      kick = Math.sin(2 * Math.PI * kFreq * kPhase) * kEnv * 0.52;
    }

    // Off-beat / snare / hi-hat texture (deterministic pseudo-noise)
    const sixteenth = Math.floor(beatPos * 4);
    const sixteenthPhase = (beatPos * 4 - sixteenth) * (beatSec / 4);
    const noise = Math.sin(i * 12.9898) * 43758.5453;
    const rand = (noise - Math.floor(noise)) * 2 - 1;

    let hat = 0;
    if (sixteenth % 2 === 1 || style === 'techno') {
      hat = rand * Math.exp(-sixteenthPhase * 42) * (sixteenth % 4 === 2 ? 0.16 : 0.08);
    }

    let snare = 0;
    if (Math.floor(beatPos) % 2 === 1) {
      snare = rand * Math.exp(-beatPhase * beatSec * 18) * 0.22;
    }

    // Sub bass + warm FM bassline
    const bassEnv = style === 'house' ? Math.sin(Math.PI * Math.min(1, beatPhase * 1.2)) : 0.7;
    const sub = Math.sin(2 * Math.PI * bassFreq * t) * 0.25 * bassEnv;

    // Harmonic arpeggio pad
    const arpNotes = [0, 4, 7, 11];
    const arpNote = arpNotes[sixteenth % arpNotes.length];
    const arpFreq = bassFreq * 2 * Math.pow(2, arpNote / 12);
    const arpEnv = Math.exp(-sixteenthPhase * (style === 'downtempo' ? 6 : 11));
    const arp =
      (Math.sin(2 * Math.PI * arpFreq * t) * 0.16 +
        Math.sin(2 * Math.PI * arpFreq * 2 * t) * 0.05) *
      arpEnv;

    // Gentle fade in/out
    const fadeIn = Math.min(1, t / 0.3);
    const fadeOut = Math.min(1, (durationSec - t) / 0.5);

    samples[i] = Math.tanh((kick + hat + snare + sub + arp) * 0.9) * fadeIn * fadeOut;
  }

  return {
    blob: encodeWavFromFloat32(samples, sampleRate),
    peaks: extractWaveformPeaks(samples, 128),
  };
}

export function createDemoTracks(): Track[] {
  const track1 = synthesizeGrooveTrack(122, 32, 55, [0, 0, -2, 3], 'house');
  const track2 = synthesizeGrooveTrack(96, 32, 49, [0, 5, 3, -2], 'downtempo');
  const track3 = synthesizeGrooveTrack(128, 32, 65.4, [0, -4, 3, 5], 'techno');

  const lyrics1 = `[00:00.50] Midnight ferrofluid rising to the low-end pulse
[00:04.20] Magnetic ripples dancing across dark steel
[00:08.10] Every bass transient pulls the surface into bloom
[00:12.00] Drop your own MP3, FLAC, or WAV files anywhere here
[00:16.00] Dynamic lyrics automatically sync from open internet sources
[00:20.00] Cover art resolves in-file, in-folder, then online
[00:24.00] Switch to Visualizer or DJ Deck in the navigation bar
[00:28.00] Lock the groove at 122 BPM and record your live mix`;

  const lyrics2 = `[00:00.50] Analog horizon drifting at ninety-six beats
[00:05.00] Warm harmonic chords breathe through the oscilloscope
[00:10.00] Curate custom playlists and save your favorite visual presets
[00:15.00] Click any lyric line to scrub directly to that moment
[00:20.00] Sculpt the frequency balance with three-band DJ EQ
[00:25.00] Blend decks seamlessly across the equal-power crossfader`;

  const lyrics3 = `[00:00.50] Pulse geometry locked at one twenty-eight
[00:03.80] Rainbow waveforms cascade into deep spatial light
[00:07.60] Trigger live sampler pads on the downbeat
[00:11.40] Beatmatch two local tracks with instant tempo sync
[00:15.20] Capture your performance straight to downloadable WAV
[00:19.00] Built for effortless local listening and tactile mixing`;

  const l1 = parseLrcLyrics(lyrics1);
  const l2 = parseLrcLyrics(lyrics2);
  const l3 = parseLrcLyrics(lyrics3);

  return [
    {
      id: 'demo-ferrofluid',
      title: 'Midnight Ferrofluid (Demo)',
      artist: 'Djukebox Studio',
      album: 'Acoustic Geometry',
      duration: 32,
      bpm: 122,
      fileName: 'midnight_ferrofluid_demo.wav',
      folderPath: '',
      audioUrl: URL.createObjectURL(track1.blob),
      coverUrl: createGeometricCoverSvg('Midnight Ferrofluid', '#E05A2B', '#F59E0B', 'rings'),
      coverSource: 'generated',
      lyrics: {
        found: true,
        synced: l1,
        plain: l1.map((l) => l.text).join('\n'),
        source: 'Built-in Demo',
        instrumental: false,
        offsetSeconds: 0,
      },
      waveformPeaks: track1.peaks,
      isDemo: true,
      addedAt: 1,
    },
    {
      id: 'demo-analog-horizon',
      title: 'Analog Horizon (Demo)',
      artist: 'Djukebox Studio',
      album: 'Acoustic Geometry',
      duration: 32,
      bpm: 96,
      fileName: 'analog_horizon_demo.wav',
      folderPath: '',
      audioUrl: URL.createObjectURL(track2.blob),
      coverUrl: createGeometricCoverSvg('Analog Horizon', '#38BDF8', '#6366F1', 'waves'),
      coverSource: 'generated',
      lyrics: {
        found: true,
        synced: l2,
        plain: l2.map((l) => l.text).join('\n'),
        source: 'Built-in Demo',
        instrumental: false,
        offsetSeconds: 0,
      },
      waveformPeaks: track2.peaks,
      isDemo: true,
      addedAt: 2,
    },
    {
      id: 'demo-pulse-geometry',
      title: 'Pulse Geometry (Demo)',
      artist: 'Djukebox Studio',
      album: 'Acoustic Geometry',
      duration: 32,
      bpm: 128,
      fileName: 'pulse_geometry_demo.wav',
      folderPath: '',
      audioUrl: URL.createObjectURL(track3.blob),
      coverUrl: createGeometricCoverSvg('Pulse Geometry', '#10B981', '#E05A2B', 'grid'),
      coverSource: 'generated',
      lyrics: {
        found: true,
        synced: l3,
        plain: l3.map((l) => l.text).join('\n'),
        source: 'Built-in Demo',
        instrumental: false,
        offsetSeconds: 0,
      },
      waveformPeaks: track3.peaks,
      isDemo: true,
      addedAt: 3,
    },
  ];
}

export const BUILT_IN_VISUALIZER_PRESETS: VisualizerPreset[] = [
  {
    id: 'preset-iron-slime-default',
    name: 'Liquid Ferrofluid',
    effect: 'iron-slime',
    isBuiltIn: true,
    params: {
      sensitivity: 1.25,
      smoothing: 0.78,
      speed: 1.0,
      complexity: 1.0,
      glow: 0.9,
      primaryColor: '#E05A2B',
      secondaryColor: '#94A3B8',
      autoOrbit: true,
      zoom: 1.0,
    },
  },
  {
    id: 'preset-oscilloscope-default',
    name: 'Phosphor CRT Trace',
    effect: 'oscilloscope',
    isBuiltIn: true,
    params: {
      sensitivity: 1.15,
      smoothing: 0.65,
      speed: 1.0,
      complexity: 1.0,
      glow: 1.1,
      primaryColor: '#22C55E',
      secondaryColor: '#38BDF8',
      autoOrbit: false,
      zoom: 1.0,
      xyMode: false,
    },
  },
  {
    id: 'preset-ink-water-default',
    name: 'Marbled Ink Plume',
    effect: 'ink-water',
    isBuiltIn: true,
    params: {
      sensitivity: 1.2,
      smoothing: 0.82,
      speed: 0.85,
      complexity: 1.1,
      glow: 0.75,
      primaryColor: '#1E7BB8',
      secondaryColor: '#F3C14B',
      autoOrbit: true,
      zoom: 1.0,
    },
  },
  {
    id: 'preset-dendrogram-default',
    name: 'Synaptic Pulse Net',
    effect: 'dendrogram',
    isBuiltIn: true,
    params: {
      sensitivity: 1.3,
      smoothing: 0.74,
      speed: 1.0,
      complexity: 1.0,
      glow: 0.9,
      primaryColor: '#38BDF8',
      secondaryColor: '#F59E0B',
      autoOrbit: false,
      zoom: 1.0,
    },
  },
  {
    id: 'preset-rainbow-waveforms-default',
    name: 'Spectral Terrain 3D',
    effect: 'rainbow-waveforms',
    isBuiltIn: true,
    params: {
      sensitivity: 1.2,
      smoothing: 0.75,
      speed: 1.1,
      complexity: 1.0,
      glow: 1.0,
      primaryColor: '#F43F5E',
      secondaryColor: '#38BDF8',
      autoOrbit: true,
      zoom: 1.0,
    },
  },
  {
    id: 'preset-circular-rgb-default',
    name: 'Circular RGB Halo',
    effect: 'circular-rgb',
    isBuiltIn: true,
    params: {
      sensitivity: 1.25,
      smoothing: 0.76,
      speed: 1.0,
      complexity: 1.0,
      glow: 1.0,
      primaryColor: '#F43F5E',
      secondaryColor: '#38BDF8',
      autoOrbit: false,
      zoom: 1.0,
    },
  },
];

export function synthesizeSamplerPads(audioCtx: AudioContext): Array<{
  id: string;
  name: string;
  shortcut: string;
  buffer: AudioBuffer;
}> {
  const sr = audioCtx.sampleRate;
  const makeBuffer = (sec: number, fn: (t: number, i: number) => number): AudioBuffer => {
    const len = Math.floor(sr * sec);
    const buf = audioCtx.createBuffer(1, len, sr);
    const data = buf.getChannelData(0);
    for (let i = 0; i < len; i++) {
      data[i] = fn(i / sr, i);
    }
    return buf;
  };

  return [
    {
      id: 'pad-1',
      name: '808 Kick',
      shortcut: '1',
      buffer: makeBuffer(0.45, (t) => {
        const freq = 48 + 140 * Math.exp(-t * 36);
        return Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 9.5) * 0.92;
      }),
    },
    {
      id: 'pad-2',
      name: 'Tight Snare',
      shortcut: '2',
      buffer: makeBuffer(0.28, (t, i) => {
        const n = Math.sin(i * 12.9898) * 43758.5453;
        const rand = (n - Math.floor(n)) * 2 - 1;
        const body = Math.sin(2 * Math.PI * 190 * t) * Math.exp(-t * 22);
        return (body * 0.55 + rand * Math.exp(-t * 16) * 0.55);
      }),
    },
    {
      id: 'pad-3',
      name: 'Crisp Hat',
      shortcut: '3',
      buffer: makeBuffer(0.14, (t, i) => {
        const n = Math.sin(i * 78.233) * 43758.5453;
        const rand = (n - Math.floor(n)) * 2 - 1;
        return rand * Math.exp(-t * 38) * 0.6;
      }),
    },
    {
      id: 'pad-4',
      name: 'Club Clap',
      shortcut: '4',
      buffer: makeBuffer(0.32, (t, i) => {
        const n = Math.sin(i * 45.123) * 43758.5453;
        const rand = (n - Math.floor(n)) * 2 - 1;
        const burst = (t < 0.03 ? (Math.floor(t * 100) % 2 === 0 ? 1 : 0.2) : 1);
        return rand * burst * Math.exp(-t * 14) * 0.65;
      }),
    },
    {
      id: 'pad-5',
      name: 'Chord Stab',
      shortcut: '5',
      buffer: makeBuffer(0.55, (t) => {
        const freqs = [261.63, 311.13, 392.0, 466.16];
        let sum = 0;
        for (const f of freqs) sum += Math.sin(2 * Math.PI * f * t);
        return (sum / freqs.length) * Math.exp(-t * 6.5) * 0.75;
      }),
    },
    {
      id: 'pad-6',
      name: 'Sub Drop',
      shortcut: '6',
      buffer: makeBuffer(0.9, (t) => {
        const freq = 110 * Math.pow(0.32, t);
        return Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 3.2) * 0.85;
      }),
    },
    {
      id: 'pad-7',
      name: 'Siren Sweep',
      shortcut: '7',
      buffer: makeBuffer(0.65, (t) => {
        const freq = 420 + 680 * Math.sin(t * 14);
        return Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 4.5) * 0.45;
      }),
    },
    {
      id: 'pad-8',
      name: 'Rim Click',
      shortcut: '8',
      buffer: makeBuffer(0.12, (t) => {
        return (
          (Math.sin(2 * Math.PI * 820 * t) + Math.sin(2 * Math.PI * 1640 * t) * 0.5) *
          Math.exp(-t * 45) *
          0.65
        );
      }),
    },
  ];
}
