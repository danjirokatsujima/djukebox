import {
  Circle,
  Download,
  Lock,
  Mic,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Upload,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import type { DjDeckId, SamplerPadInfo, Track } from '../types/music';
import {
  loadPersistedDjTabState,
  type PersistedDeckState,
  savePersistedDjTabState,
} from '../utils/storage';
import { CoverArtwork } from './CoverArtwork';

interface DjModeViewProps {
  tracks: Track[];
  hydrated: boolean;
  isActive: boolean;
}

interface DeckUiState {
  trackId: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  pitchRate: number; // 0.84 .. 1.16
  keyLock: boolean;
  cuePoint: number;
  loopBeats: number; // 0 (off), 4, 8
  loopStart: number;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  killLow: boolean;
  killMid: boolean;
  killHigh: boolean;
  colorFilter: number; // -1 .. +1
  volume: number;
  platterAngle: number;
}

function buildInitialDeckState(saved: Partial<PersistedDeckState> | undefined, fallbackTrackId: string): DeckUiState {
  return {
    trackId: typeof saved?.trackId === 'string' && saved.trackId ? saved.trackId : fallbackTrackId,
    isPlaying: false,
    currentTime: 0,
    duration: 0,
    pitchRate: typeof saved?.pitchRate === 'number' ? saved.pitchRate : 1.0,
    keyLock: typeof saved?.keyLock === 'boolean' ? saved.keyLock : true,
    cuePoint: 0,
    loopBeats: 0,
    loopStart: 0,
    eqLow: typeof saved?.eqLow === 'number' ? saved.eqLow : 0,
    eqMid: typeof saved?.eqMid === 'number' ? saved.eqMid : 0,
    eqHigh: typeof saved?.eqHigh === 'number' ? saved.eqHigh : 0,
    killLow: Boolean(saved?.killLow),
    killMid: Boolean(saved?.killMid),
    killHigh: Boolean(saved?.killHigh),
    colorFilter: typeof saved?.colorFilter === 'number' ? saved.colorFilter : 0,
    volume: typeof saved?.volume === 'number' ? saved.volume : 0.88,
    platterAngle: 0,
  };
}

function formatTimecode(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '00:00.0';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  const tenth = Math.floor((sec % 1) * 10);
  return `${m.toString().padStart(2, '0')}:${s.toString().padStart(2, '0')}.${tenth}`;
}

export function DjModeView({ tracks, hydrated, isActive }: DjModeViewProps) {
  const initialSavedRef = useRef(loadPersistedDjTabState());

  const [deckA, setDeckA] = useState<DeckUiState>(() =>
    buildInitialDeckState(initialSavedRef.current.deckA, tracks[0]?.id || ''),
  );

  const [deckB, setDeckB] = useState<DeckUiState>(() =>
    buildInitialDeckState(
      initialSavedRef.current.deckB,
      tracks[2]?.id || tracks[1]?.id || tracks[0]?.id || '',
    ),
  );

  const [crossfader, setCrossfader] = useState<number>(
    () => (typeof initialSavedRef.current.crossfader === 'number' ? initialSavedRef.current.crossfader : 0),
  );
  const [crossfaderCurve, setCrossfaderCurve] = useState<'smooth' | 'cut'>(
    () => (initialSavedRef.current.crossfaderCurve === 'cut' ? 'cut' : 'smooth'),
  );
  const [vuLevels, setVuLevels] = useState<{ a: number; b: number; master: number }>({
    a: 0,
    b: 0,
    master: 0,
  });

  const [pads, setPads] = useState<SamplerPadInfo[]>([]);
  const [activePadId, setActivePadId] = useState<string | null>(null);
  const [samplerVol, setSamplerVol] = useState<number>(
    () => (typeof initialSavedRef.current.samplerVol === 'number' ? initialSavedRef.current.samplerVol : 0.9),
  );
  const [captureTargetMode, setCaptureTargetMode] = useState(false);

  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [recordedMixUrl, setRecordedMixUrl] = useState<string | null>(null);

  const deckARef = useRef(deckA);
  const deckBRef = useRef(deckB);
  deckARef.current = deckA;
  deckBRef.current = deckB;

  const sampleUploadInputRef = useRef<HTMLInputElement | null>(null);
  const uploadTargetPadRef = useRef<string | null>(null);
  const platterDragRef = useRef<{ deck: DjDeckId; lastAngle: number } | null>(null);

  const trackA = tracks.find((t) => t.id === deckA.trackId) || null;
  const trackB = tracks.find((t) => t.id === deckB.trackId) || null;

  // Validate or pick default tracks once IndexedDB hydration completes
  useEffect(() => {
    if (!hydrated || tracks.length === 0) return;
    setDeckA((d) => {
      if (d.trackId && tracks.some((t) => t.id === d.trackId)) return d;
      const fallback = tracks[0];
      return fallback ? { ...d, trackId: fallback.id, duration: fallback.duration || 0 } : d;
    });
    setDeckB((d) => {
      if (d.trackId && tracks.some((t) => t.id === d.trackId)) return d;
      const fallback = tracks[2] || tracks[1] || tracks[0];
      return fallback ? { ...d, trackId: fallback.id, duration: fallback.duration || 0 } : d;
    });
  }, [hydrated, tracks]);

  // Initialize audio engine, restore audio EQ/mixer settings & sampler pads
  useEffect(() => {
    audioEngine.ensureInitialized();
    setPads(audioEngine.getSamplerPads());

    const applyDeckParams = (deck: DjDeckId, d: DeckUiState) => {
      audioEngine.setDeckEq(deck, 'low', d.killLow ? -26 : d.eqLow);
      audioEngine.setDeckEq(deck, 'mid', d.killMid ? -26 : d.eqMid);
      audioEngine.setDeckEq(deck, 'high', d.killHigh ? -26 : d.eqHigh);
      audioEngine.setDeckColorFilter(deck, d.colorFilter);
      audioEngine.setDeckVolume(deck, d.volume);
    };
    applyDeckParams('A', deckARef.current);
    applyDeckParams('B', deckBRef.current);
    audioEngine.setCrossfader(crossfader, crossfaderCurve);
    audioEngine.setSamplerVolume(samplerVol);
  }, []);

  // Persist DJ tab configuration to localStorage
  useEffect(() => {
    if (!hydrated) return;
    const toSaved = (d: DeckUiState): PersistedDeckState => ({
      trackId: d.trackId,
      pitchRate: d.pitchRate,
      keyLock: d.keyLock,
      eqLow: d.eqLow,
      eqMid: d.eqMid,
      eqHigh: d.eqHigh,
      killLow: d.killLow,
      killMid: d.killMid,
      killHigh: d.killHigh,
      colorFilter: d.colorFilter,
      volume: d.volume,
    });
    savePersistedDjTabState({
      deckA: toSaved(deckA),
      deckB: toSaved(deckB),
      crossfader,
      crossfaderCurve,
      samplerVol,
    });
  }, [
    hydrated,
    deckA.trackId,
    deckA.pitchRate,
    deckA.keyLock,
    deckA.eqLow,
    deckA.eqMid,
    deckA.eqHigh,
    deckA.killLow,
    deckA.killMid,
    deckA.killHigh,
    deckA.colorFilter,
    deckA.volume,
    deckB.trackId,
    deckB.pitchRate,
    deckB.keyLock,
    deckB.eqLow,
    deckB.eqMid,
    deckB.eqHigh,
    deckB.killLow,
    deckB.killMid,
    deckB.killHigh,
    deckB.colorFilter,
    deckB.volume,
    crossfader,
    crossfaderCurve,
    samplerVol,
  ]);

  // Load track sources when deck trackId changes
  useEffect(() => {
    audioEngine.ensureInitialized();
    const audioA = audioEngine.getDeckAudio('A');
    if (audioA && trackA && audioA.src !== trackA.audioUrl) {
      const wasPlaying = !audioA.paused;
      audioA.src = trackA.audioUrl;
      audioA.playbackRate = deckARef.current.pitchRate;
      audioA.preservesPitch = deckARef.current.keyLock;
      audioA.load();
      setDeckA((d) => ({
        ...d,
        currentTime: 0,
        duration: trackA.duration || 0,
        cuePoint: 0,
        loopBeats: 0,
        isPlaying: false,
      }));
      if (wasPlaying) {
        void audioA.play();
        setDeckA((d) => ({ ...d, isPlaying: true }));
      }
    }
  }, [trackA?.id, trackA?.audioUrl]);

  useEffect(() => {
    audioEngine.ensureInitialized();
    const audioB = audioEngine.getDeckAudio('B');
    if (audioB && trackB && audioB.src !== trackB.audioUrl) {
      const wasPlaying = !audioB.paused;
      audioB.src = trackB.audioUrl;
      audioB.playbackRate = deckBRef.current.pitchRate;
      audioB.preservesPitch = deckBRef.current.keyLock;
      audioB.load();
      setDeckB((d) => ({
        ...d,
        currentTime: 0,
        duration: trackB.duration || 0,
        cuePoint: 0,
        loopBeats: 0,
        isPlaying: false,
      }));
      if (wasPlaying) {
        void audioB.play();
        setDeckB((d) => ({ ...d, isPlaying: true }));
      }
    }
  }, [trackB?.id, trackB?.audioUrl]);

  // Continuous playhead, loop enforcement, platter rotation & VU metering loop
  useEffect(() => {
    let rafId = 0;
    let lastTime = performance.now();
    let lastMetersNonZero = true;

    const step = (now: number) => {
      const dt = Math.min((now - lastTime) / 1000, 0.1);
      lastTime = now;

      const audioA = audioEngine.getDeckAudio('A');
      const audioB = audioEngine.getDeckAudio('B');
      const aPlaying = Boolean(audioA && !audioA.paused);
      const bPlaying = Boolean(audioB && !audioB.paused);

      if (audioA) {
        const dA = deckARef.current;
        if (aPlaying && dA.loopBeats > 0 && trackA) {
          const beatSec = 60 / (trackA.bpm || 120);
          const loopEnd = dA.loopStart + dA.loopBeats * beatSec;
          if (audioA.currentTime >= loopEnd) {
            audioA.currentTime = dA.loopStart;
          }
        }
        if (isActive && (aPlaying || dA.isPlaying || Math.abs((audioA.currentTime || 0) - dA.currentTime) > 0.01)) {
          setDeckA((prev) => ({
            ...prev,
            currentTime: audioA.currentTime || 0,
            duration: Number.isFinite(audioA.duration) && audioA.duration > 0 ? audioA.duration : prev.duration,
            isPlaying: aPlaying,
            platterAngle: !aPlaying
              ? prev.platterAngle
              : (prev.platterAngle + dt * 200 * prev.pitchRate) % 360,
          }));
        }
      }

      if (audioB) {
        const dB = deckBRef.current;
        if (bPlaying && dB.loopBeats > 0 && trackB) {
          const beatSec = 60 / (trackB.bpm || 120);
          const loopEnd = dB.loopStart + dB.loopBeats * beatSec;
          if (audioB.currentTime >= loopEnd) {
            audioB.currentTime = dB.loopStart;
          }
        }
        if (isActive && (bPlaying || dB.isPlaying || Math.abs((audioB.currentTime || 0) - dB.currentTime) > 0.01)) {
          setDeckB((prev) => ({
            ...prev,
            currentTime: audioB.currentTime || 0,
            duration: Number.isFinite(audioB.duration) && audioB.duration > 0 ? audioB.duration : prev.duration,
            isPlaying: bPlaying,
            platterAngle: !bPlaying
              ? prev.platterAngle
              : (prev.platterAngle + dt * 200 * prev.pitchRate) % 360,
          }));
        }
      }

      if (isActive) {
        const lvlA = audioEngine.getDeckLevel('A');
        const lvlB = audioEngine.getDeckLevel('B');
        const masterData = audioEngine.getAnalysisData();
        const aVal = Math.min(1, lvlA * 1.4);
        const bVal = Math.min(1, lvlB * 1.4);
        const mVal = Math.min(1, masterData.rms * 2.2);
        const anyNonZero = aVal > 0.002 || bVal > 0.002 || mVal > 0.002;
        if (anyNonZero || lastMetersNonZero) {
          lastMetersNonZero = anyNonZero;
          setVuLevels({ a: aVal, b: bVal, master: mVal });
        }
      }

      rafId = requestAnimationFrame(step);
    };

    rafId = requestAnimationFrame(step);
    return () => cancelAnimationFrame(rafId);
  }, [trackA?.bpm, trackB?.bpm, isActive]);

  // Recording timer
  useEffect(() => {
    if (!isRecording) return;
    const id = window.setInterval(() => {
      setRecordSeconds((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRecording]);

  // Keyboard shortcuts 1..8 for live sampler pads (scoped to active DJ tab)
  useEffect(() => {
    if (!isActive) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLSelectElement) return;
      const idx = Number(e.key) - 1;
      if (idx >= 0 && idx < pads.length) {
        const pad = pads[idx];
        audioEngine.triggerSamplerPad(pad.id, samplerVol);
        setActivePadId(pad.id);
        window.setTimeout(() => setActivePadId(null), 160);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pads, samplerVol, isActive]);

  // Deck action helpers
  const togglePlayDeck = (deck: DjDeckId) => {
    audioEngine.ensureInitialized();
    const audio = audioEngine.getDeckAudio(deck);
    if (!audio || !audio.src) return;
    if (audio.paused) {
      void audio.play();
    } else {
      audio.pause();
    }
  };

  const handleCueDeck = (deck: DjDeckId) => {
    audioEngine.ensureInitialized();
    const audio = audioEngine.getDeckAudio(deck);
    if (!audio) return;
    const state = deck === 'A' ? deckA : deckB;
    const setState = deck === 'A' ? setDeckA : setDeckB;
    if (audio.paused) {
      setState((d) => ({ ...d, cuePoint: audio.currentTime }));
    } else {
      audio.pause();
      audio.currentTime = state.cuePoint;
    }
  };

  const handleSeekDeck = (deck: DjDeckId, time: number) => {
    const audio = audioEngine.getDeckAudio(deck);
    if (!audio) return;
    const dur = audio.duration || 0;
    audio.currentTime = Math.max(0, Math.min(dur, time));
  };

  const handlePitchDeck = (deck: DjDeckId, rate: number) => {
    const clamped = Math.max(0.84, Math.min(1.16, rate));
    const audio = audioEngine.getDeckAudio(deck);
    const setState = deck === 'A' ? setDeckA : setDeckB;
    if (audio) audio.playbackRate = clamped;
    setState((d) => ({ ...d, pitchRate: clamped }));
  };

  const handleSyncDeck = (targetDeck: DjDeckId) => {
    const sourceTrack = targetDeck === 'A' ? trackB : trackA;
    const sourceState = targetDeck === 'A' ? deckB : deckA;
    const targetTrack = targetDeck === 'A' ? trackA : trackB;
    if (!sourceTrack || !targetTrack) return;

    const sourceEffectiveBpm = (sourceTrack.bpm || 120) * sourceState.pitchRate;
    const neededRate = sourceEffectiveBpm / (targetTrack.bpm || 120);
    handlePitchDeck(targetDeck, neededRate);
  };

  const toggleLoopDeck = (deck: DjDeckId, beats: number) => {
    const audio = audioEngine.getDeckAudio(deck);
    const setState = deck === 'A' ? setDeckA : setDeckB;
    const curState = deck === 'A' ? deckA : deckB;
    if (!audio) return;
    if (curState.loopBeats === beats) {
      setState((d) => ({ ...d, loopBeats: 0 }));
    } else {
      setState((d) => ({ ...d, loopBeats: beats, loopStart: audio.currentTime }));
    }
  };

  const updateEq = (deck: DjDeckId, band: 'low' | 'mid' | 'high', val: number) => {
    const setState = deck === 'A' ? setDeckA : setDeckB;
    setState((d) => {
      const next = { ...d };
      if (band === 'low') {
        next.eqLow = val;
        audioEngine.setDeckEq(deck, 'low', next.killLow ? -26 : val);
      } else if (band === 'mid') {
        next.eqMid = val;
        audioEngine.setDeckEq(deck, 'mid', next.killMid ? -26 : val);
      } else {
        next.eqHigh = val;
        audioEngine.setDeckEq(deck, 'high', next.killHigh ? -26 : val);
      }
      return next;
    });
  };

  const toggleKillEq = (deck: DjDeckId, band: 'low' | 'mid' | 'high') => {
    const setState = deck === 'A' ? setDeckA : setDeckB;
    setState((d) => {
      const next = { ...d };
      if (band === 'low') {
        next.killLow = !d.killLow;
        audioEngine.setDeckEq(deck, 'low', next.killLow ? -26 : d.eqLow);
      } else if (band === 'mid') {
        next.killMid = !d.killMid;
        audioEngine.setDeckEq(deck, 'mid', next.killMid ? -26 : d.eqMid);
      } else {
        next.killHigh = !d.killHigh;
        audioEngine.setDeckEq(deck, 'high', next.killHigh ? -26 : d.eqHigh);
      }
      return next;
    });
  };

  // Platter pointer scratch/scrub
  const onPlatterPointerDown = (deck: DjDeckId, e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angle = Math.atan2(e.clientY - cy, e.clientX - cx);
    platterDragRef.current = { deck, lastAngle: angle };
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const onPlatterPointerMove = (deck: DjDeckId, e: React.PointerEvent<HTMLDivElement>) => {
    const drag = platterDragRef.current;
    if (!drag || drag.deck !== deck) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const angle = Math.atan2(e.clientY - cy, e.clientX - cx);
    let delta = angle - drag.lastAngle;
    if (delta > Math.PI) delta -= Math.PI * 2;
    if (delta < -Math.PI) delta += Math.PI * 2;
    drag.lastAngle = angle;

    const audio = audioEngine.getDeckAudio(deck);
    if (audio && audio.duration) {
      audio.currentTime = Math.max(0, Math.min(audio.duration, audio.currentTime + delta * 0.65));
    }
    const setState = deck === 'A' ? setDeckA : setDeckB;
    setState((d) => ({ ...d, platterAngle: (d.platterAngle + (delta * 180) / Math.PI) % 360 }));
  };

  const onPlatterPointerUp = () => {
    platterDragRef.current = null;
  };

  const toggleRecording = () => {
    if (!isRecording) {
      if (recordedMixUrl) {
        URL.revokeObjectURL(recordedMixUrl);
        setRecordedMixUrl(null);
      }
      setRecordSeconds(0);
      audioEngine.startMixRecording();
      setIsRecording(true);
    } else {
      const wavBlob = audioEngine.stopMixRecording();
      setIsRecording(false);
      if (wavBlob) {
        setRecordedMixUrl(URL.createObjectURL(wavBlob));
      }
    }
  };

  const handlePadClick = (padId: string) => {
    if (captureTargetMode) {
      const updated = audioEngine.captureRollingSliceToPad(padId, 1.5);
      if (updated) {
        setPads(audioEngine.getSamplerPads());
      }
      setCaptureTargetMode(false);
      return;
    }
    audioEngine.triggerSamplerPad(padId, samplerVol);
    setActivePadId(padId);
    window.setTimeout(() => setActivePadId(null), 150);
  };

  const renderDeck = (deck: DjDeckId, state: DeckUiState, setState: React.Dispatch<React.SetStateAction<DeckUiState>>, track: Track | null) => {
    const effectiveBpm = ((track?.bpm || 120) * state.pitchRate).toFixed(1);
    const pitchPct = ((state.pitchRate - 1) * 100).toFixed(1);
    const progress = state.duration > 0 ? state.currentTime / state.duration : 0;
    const deckAccent = deck === 'A' ? '#E05A2B' : '#3B82F6';

    return (
      <div className="rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-3.5 sm:p-4 flex flex-col gap-4">
        {/* Deck Header & Track Selector */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span
              className="w-7 h-7 rounded-md flex items-center justify-center text-xs font-bold text-white shrink-0"
              style={{ backgroundColor: deckAccent }}
            >
              {deck}
            </span>
            <select
              value={state.trackId}
              onChange={(e) => setState((d) => ({ ...d, trackId: e.target.value }))}
              aria-label={`Select track for Deck ${deck}`}
              className="min-w-0 flex-1 max-w-full sm:max-w-[230px] px-2.5 py-1.5 text-xs font-medium rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-900 dark:text-neutral-100 truncate focus:outline-none focus:border-[#E05A2B]"
            >
              {tracks.map((t) => (
                <option key={t.id} value={t.id} className="bg-white dark:bg-[#14161D]">
                  {t.title} — {t.artist} ({t.bpm} BPM)
                </option>
              ))}
            </select>
          </div>

          <div className="text-right shrink-0">
            <div className="text-sm font-mono tabular-nums font-semibold text-neutral-900 dark:text-white">
              {effectiveBpm} BPM
            </div>
            <div className="text-[11px] font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
              {formatTimecode(state.currentTime)} / {formatTimecode(state.duration)}
            </div>
          </div>
        </div>

        {/* Waveform Strip with Scrubbing */}
        <div
          role="slider"
          aria-label={`Deck ${deck} waveform seek`}
          aria-valuemin={0}
          aria-valuemax={state.duration || 100}
          aria-valuenow={state.currentTime}
          tabIndex={0}
          onClick={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
            handleSeekDeck(deck, ratio * state.duration);
          }}
          className="relative h-14 rounded-lg bg-neutral-100 dark:bg-[#090A0D] border border-neutral-200 dark:border-white/10 px-2 flex items-center gap-[2px] cursor-pointer overflow-hidden select-none"
        >
          {(track?.waveformPeaks || []).map((pk, idx, arr) => {
            const played = idx / arr.length <= progress;
            return (
              <div
                key={idx}
                className="flex-1 rounded-full transition-colors"
                style={{
                  height: `${Math.max(14, pk * 88)}%`,
                  backgroundColor: played
                    ? deckAccent
                    : 'rgba(130, 138, 155, 0.35)',
                }}
              />
            );
          })}
          {/* Playhead line */}
          <div
            className="absolute top-0 bottom-0 w-0.5 bg-neutral-900 dark:bg-white pointer-events-none"
            style={{ left: `${progress * 100}%` }}
          />
          {/* Cue marker */}
          {state.duration > 0 && state.cuePoint > 0 && (
            <div
              className="absolute top-0 bottom-0 w-0.5 bg-amber-400 pointer-events-none"
              style={{ left: `${(state.cuePoint / state.duration) * 100}%` }}
            />
          )}
        </div>

        {/* Platter + Pitch Control Split */}
        <div className="flex items-center justify-between gap-2.5 sm:gap-4">
          {/* Interactive Tactile Vinyl Platter */}
          <div className="flex flex-col items-center gap-2 flex-1 min-w-0">
            <div
              onPointerDown={(e) => onPlatterPointerDown(deck, e)}
              onPointerMove={(e) => onPlatterPointerMove(deck, e)}
              onPointerUp={onPlatterPointerUp}
              onPointerCancel={onPlatterPointerUp}
              title="Drag platter to scrub or scratch"
              className="relative w-36 h-36 sm:w-44 sm:h-44 rounded-full bg-neutral-900 dark:bg-[#08090C] border-4 border-neutral-300 dark:border-neutral-800 shadow-inner flex items-center justify-center cursor-grab active:cursor-grabbing select-none touch-none"
              style={{ transform: `rotate(${state.platterAngle}deg)` }}
            >
              {/* Vinyl groove rings */}
              <div className="absolute inset-2 rounded-full border border-white/10 pointer-events-none" />
              <div className="absolute inset-5 rounded-full border border-white/10 pointer-events-none" />
              <div className="absolute inset-8 rounded-full border border-white/10 pointer-events-none" />
              {/* Cue position tick on platter rim */}
              <div
                className="absolute top-1.5 left-1/2 -translate-x-1/2 w-1.5 h-3 rounded-full pointer-events-none"
                style={{ backgroundColor: deckAccent }}
              />
              {/* Center Album Art Label */}
              <div className="w-16 h-16 sm:w-20 sm:h-20 rounded-full overflow-hidden border-2 border-neutral-700 pointer-events-none">
                <CoverArtwork
                  coverUrl={track?.coverUrl || null}
                  title={track?.title || 'Empty'}
                  sizeClass="w-full h-full"
                  roundedClass="rounded-full"
                />
              </div>
              <div className="absolute w-3 h-3 rounded-full bg-neutral-200 dark:bg-neutral-400 border border-neutral-800 pointer-events-none" />
            </div>

            {/* Transport & Loop Row */}
            <div className="flex flex-wrap items-center justify-center gap-1.5">
              <button
                type="button"
                onClick={() => handleCueDeck(deck)}
                className="px-3 py-2 rounded-md text-xs font-semibold border border-amber-500/40 text-amber-600 dark:text-amber-400 hover:bg-amber-500/10 transition-colors"
              >
                CUE
              </button>
              <button
                type="button"
                onClick={() => togglePlayDeck(deck)}
                className="px-4 py-2 rounded-md text-xs font-semibold text-white flex items-center gap-1.5 transition-opacity hover:opacity-90"
                style={{ backgroundColor: deckAccent }}
              >
                {state.isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
                <span>{state.isPlaying ? 'PAUSE' : 'PLAY'}</span>
              </button>
              <button
                type="button"
                onClick={() => toggleLoopDeck(deck, 4)}
                className={`px-2.5 py-2 rounded-md text-xs font-mono border transition-colors ${
                  state.loopBeats === 4
                    ? 'border-[#E05A2B] bg-[#E05A2B]/15 text-[#E05A2B]'
                    : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300'
                }`}
              >
                <Repeat className="w-3 h-3 inline mr-1" />4
              </button>
              <button
                type="button"
                onClick={() => toggleLoopDeck(deck, 8)}
                className={`px-2.5 py-2 rounded-md text-xs font-mono border transition-colors ${
                  state.loopBeats === 8
                    ? 'border-[#E05A2B] bg-[#E05A2B]/15 text-[#E05A2B]'
                    : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300'
                }`}
              >
                8
              </button>
            </div>
          </div>

          {/* Tempo / Pitch Control Column */}
          <div className="w-24 sm:w-28 shrink-0 flex flex-col items-center gap-2 border-l border-neutral-200 dark:border-white/10 pl-2.5 sm:pl-3">
            <button
              type="button"
              onClick={() => handleSyncDeck(deck)}
              className="w-full py-1.5 rounded-md text-xs font-semibold border border-neutral-300 dark:border-white/15 bg-neutral-100 dark:bg-white/5 text-neutral-900 dark:text-white hover:border-[#E05A2B] hover:text-[#E05A2B] transition-colors"
            >
              SYNC
            </button>

            <div className="text-[11px] font-mono tabular-nums text-neutral-600 dark:text-neutral-300">
              {Number(pitchPct) >= 0 ? `+${pitchPct}%` : `${pitchPct}%`}
            </div>

            <div className="h-28 flex items-center justify-center">
              <input
                type="range"
                min={0.84}
                max={1.16}
                step={0.002}
                value={state.pitchRate}
                onChange={(e) => handlePitchDeck(deck, Number(e.target.value))}
                aria-label={`Deck ${deck} tempo pitch`}
                className="w-24 -rotate-90 dj-range"
              />
            </div>

            <div className="flex items-center gap-1 w-full">
              <button
                type="button"
                onClick={() => handlePitchDeck(deck, state.pitchRate - 0.01)}
                title="Nudge slower"
                className="flex-1 py-1 text-xs font-mono rounded border border-neutral-200 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-white/5"
              >
                -
              </button>
              <button
                type="button"
                onClick={() => handlePitchDeck(deck, 1.0)}
                title="Reset pitch to 0%"
                className="p-1 rounded border border-neutral-200 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-white/5"
              >
                <RotateCcw className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => handlePitchDeck(deck, state.pitchRate + 0.01)}
                title="Nudge faster"
                className="flex-1 py-1 text-xs font-mono rounded border border-neutral-200 dark:border-white/10 hover:bg-neutral-100 dark:hover:bg-white/5"
              >
                +
              </button>
            </div>

            <button
              type="button"
              onClick={() => {
                const next = !state.keyLock;
                const audio = audioEngine.getDeckAudio(deck);
                if (audio) audio.preservesPitch = next;
                setState((d) => ({ ...d, keyLock: next }));
              }}
              className={`w-full py-1 rounded text-[11px] font-medium flex items-center justify-center gap-1 border transition-colors ${
                state.keyLock
                  ? 'border-[#E05A2B]/40 bg-[#E05A2B]/10 text-[#E05A2B]'
                  : 'border-neutral-200 dark:border-white/10 text-neutral-500'
              }`}
            >
              <Lock className="w-3 h-3" />
              <span>Key Lock</span>
            </button>
          </div>
        </div>
      </div>
    );
  };

  // Beatmatch delta readout
  const bpmA = (trackA?.bpm || 120) * deckA.pitchRate;
  const bpmB = (trackB?.bpm || 120) * deckB.pitchRate;
  const bpmDiff = Math.abs(bpmA - bpmB);

  return (
    <div className="h-full overflow-y-auto thin-scroll max-w-[1400px] mx-auto px-4 sm:px-6 py-5 space-y-5">
      {/* Top Studio Bar: Beatmatch Indicator + Live Mix Recorder */}
      <div className="flex flex-wrap items-center justify-between gap-4 px-4 py-3 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319]">
        <div className="flex items-center gap-4">
          <div>
            <h1 className="text-base font-bold text-neutral-950 dark:text-white">Dual-Deck DJ Console</h1>
            <div className="text-xs text-neutral-500 dark:text-neutral-400 flex items-center gap-2">
              <span className="font-mono tabular-nums">Deck A: {bpmA.toFixed(1)} BPM</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">Deck B: {bpmB.toFixed(1)} BPM</span>
              <span aria-hidden="true">·</span>
              <span className={`font-mono tabular-nums font-medium ${bpmDiff < 0.3 ? 'text-emerald-500' : 'text-amber-500'}`}>
                {bpmDiff < 0.3 ? 'Tempo Locked' : `Δ ${bpmDiff.toFixed(1)} BPM`}
              </span>
            </div>
          </div>
        </div>

        {/* Live Mix Recording Controls */}
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={toggleRecording}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-semibold transition-colors ${
              isRecording
                ? 'bg-red-600 text-white hover:bg-red-700'
                : 'border border-neutral-300 dark:border-white/15 text-neutral-800 dark:text-neutral-100 hover:bg-neutral-100 dark:hover:bg-white/10'
            }`}
          >
            {isRecording ? (
              <>
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop Recording</span>
                <span className="font-mono tabular-nums ml-1">{formatTimecode(recordSeconds)}</span>
              </>
            ) : (
              <>
                <Circle className="w-3.5 h-3.5 text-red-500 fill-red-500" />
                <span>Record Live Mix</span>
              </>
            )}
          </button>

          {recordedMixUrl && !isRecording && (
            <a
              href={recordedMixUrl}
              download={`djukebox-mix-${new Date().toISOString().slice(0, 10)}.wav`}
              className="flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-[#E05A2B] text-white text-xs font-semibold hover:bg-[#c94d22] transition-colors"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Download WAV</span>
            </a>
          )}
        </div>
      </div>

      {/* Main 3-Column Console: Deck A | Central Mixer | Deck B */}
      <div className="grid grid-cols-1 xl:grid-cols-[1fr_340px_1fr] gap-4 items-stretch">
        {renderDeck('A', deckA, setDeckA, trackA)}

        {/* Central 2-Channel Mixer */}
        <div className="rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 flex flex-col justify-between gap-4">
          <div className="grid grid-cols-2 gap-4">
            {/* Channel A & B EQ + Filter + Faders */}
            {(['A', 'B'] as DjDeckId[]).map((deck) => {
              const st = deck === 'A' ? deckA : deckB;
              const setSt = deck === 'A' ? setDeckA : setDeckB;
              const vu = deck === 'A' ? vuLevels.a : vuLevels.b;

              return (
                <div key={deck} className="space-y-3">
                  <div className="text-center text-xs font-semibold text-neutral-700 dark:text-neutral-300">
                    CH {deck}
                  </div>

                  {/* High / Mid / Low EQ */}
                  {(['high', 'mid', 'low'] as const).map((band) => {
                    const val = band === 'high' ? st.eqHigh : band === 'mid' ? st.eqMid : st.eqLow;
                    const killed =
                      band === 'high' ? st.killHigh : band === 'mid' ? st.killMid : st.killLow;
                    return (
                      <div key={band} className="space-y-1">
                        <div className="flex items-center justify-between text-[10px]">
                          <span className="uppercase text-neutral-500 font-medium">{band}</span>
                          <button
                            type="button"
                            onClick={() => toggleKillEq(deck, band)}
                            className={`px-1.5 py-0.5 rounded font-mono ${
                              killed
                                ? 'bg-red-500 text-white'
                                : 'bg-neutral-100 dark:bg-white/5 text-neutral-500 hover:text-neutral-900 dark:hover:text-white'
                            }`}
                          >
                            KILL
                          </button>
                        </div>
                        <input
                          type="range"
                          min={-20}
                          max={10}
                          step={0.5}
                          value={val}
                          onChange={(e) => updateEq(deck, band, Number(e.target.value))}
                          aria-label={`Deck ${deck} ${band} EQ`}
                          className="w-full dj-range"
                        />
                      </div>
                    );
                  })}

                  {/* Color Filter LPF <-> HPF */}
                  <div className="space-y-1 pt-1 border-t border-neutral-200 dark:border-white/10">
                    <div className="flex items-center justify-between text-[10px] text-neutral-500">
                      <span>FILTER</span>
                      <button
                        type="button"
                        onClick={() => {
                          audioEngine.setDeckColorFilter(deck, 0);
                          setSt((d) => ({ ...d, colorFilter: 0 }));
                        }}
                        className="font-mono hover:text-neutral-900 dark:hover:text-white"
                      >
                        {st.colorFilter === 0
                          ? 'OFF'
                          : st.colorFilter < 0
                            ? 'LPF'
                            : 'HPF'}
                      </button>
                    </div>
                    <input
                      type="range"
                      min={-1}
                      max={1}
                      step={0.05}
                      value={st.colorFilter}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        audioEngine.setDeckColorFilter(deck, v);
                        setSt((d) => ({ ...d, colorFilter: v }));
                      }}
                      aria-label={`Deck ${deck} color filter`}
                      className="w-full dj-range"
                    />
                  </div>

                  {/* Channel Volume + VU Meter */}
                  <div className="flex items-center gap-2 pt-1">
                    <div className="flex-1 space-y-1">
                      <div className="flex justify-between text-[10px] text-neutral-500">
                        <span>VOL</span>
                        <span className="font-mono tabular-nums">{Math.round(st.volume * 100)}%</span>
                      </div>
                      <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.02}
                        value={st.volume}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          audioEngine.setDeckVolume(deck, v);
                          setSt((d) => ({ ...d, volume: v }));
                        }}
                        aria-label={`Deck ${deck} volume`}
                        className="w-full dj-range"
                      />
                    </div>
                    <div className="w-2.5 h-10 rounded-full bg-neutral-200 dark:bg-white/10 overflow-hidden flex flex-col justify-end">
                      <div
                        className="w-full transition-all duration-75"
                        style={{
                          height: `${Math.round(vu * 100)}%`,
                          backgroundColor: vu > 0.85 ? '#EF4444' : deck === 'A' ? '#E05A2B' : '#3B82F6',
                        }}
                      />
                    </div>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Crossfader Section */}
          <div className="pt-3 border-t border-neutral-200 dark:border-white/10 space-y-2">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-neutral-700 dark:text-neutral-300">Crossfader</span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setCrossfader(0);
                    audioEngine.setCrossfader(0, crossfaderCurve);
                  }}
                  className="px-2 py-0.5 rounded bg-neutral-100 dark:bg-white/5 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white"
                >
                  Center
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const next = crossfaderCurve === 'smooth' ? 'cut' : 'smooth';
                    setCrossfaderCurve(next);
                    audioEngine.setCrossfader(crossfader, next);
                  }}
                  className="px-2 py-0.5 rounded border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 font-mono"
                >
                  {crossfaderCurve === 'smooth' ? 'Blend' : 'Cut'}
                </button>
              </div>
            </div>

            <div className="flex items-center gap-2 py-2">
              <span className="text-xs font-bold text-[#E05A2B]">A</span>
              <input
                type="range"
                min={-1}
                max={1}
                step={0.01}
                value={crossfader}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setCrossfader(v);
                  audioEngine.setCrossfader(v, crossfaderCurve);
                }}
                aria-label="Crossfader"
                className="flex-1 dj-crossfader"
              />
              <span className="text-xs font-bold text-blue-500">B</span>
            </div>
          </div>
        </div>

        {renderDeck('B', deckB, setDeckB, trackB)}
      </div>

      {/* Live Sampler Pad Bank */}
      <div className="rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">
              Live Performance Sampler
            </h2>
            <p className="text-xs text-neutral-500 dark:text-neutral-400">
              Click pads or press keys 1–8 to trigger live one-shots, or capture a live 1.5s loop slice from the master bus.
            </p>
          </div>

          <div className="flex items-center gap-3">
            <label className="flex items-center gap-2 text-xs text-neutral-600 dark:text-neutral-300">
              <span>Sampler Vol</span>
              <input
                type="range"
                min={0}
                max={1}
                step={0.05}
                value={samplerVol}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setSamplerVol(v);
                  audioEngine.setSamplerVolume(v);
                }}
                className="w-24 dj-range"
              />
            </label>

            <button
              type="button"
              onClick={() => setCaptureTargetMode((c) => !c)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border transition-colors ${
                captureTargetMode
                  ? 'border-[#E05A2B] bg-[#E05A2B] text-white'
                  : 'border-neutral-300 dark:border-white/15 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>{captureTargetMode ? 'Click a Pad to Capture Slice' : 'Capture Live Slice'}</span>
            </button>
          </div>
        </div>

        <input
          ref={sampleUploadInputRef}
          type="file"
          accept="audio/*"
          className="hidden"
          onChange={async (e) => {
            const file = e.target.files?.[0];
            const padId = uploadTargetPadRef.current;
            if (file && padId) {
              await audioEngine.loadCustomSampleToPad(padId, file);
              setPads(audioEngine.getSamplerPads());
            }
            e.target.value = '';
          }}
        />

        <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-8 gap-2.5">
          {pads.map((pad) => {
            const firing = activePadId === pad.id;
            return (
              <div key={pad.id} className="relative group">
                <button
                  type="button"
                  onClick={() => handlePadClick(pad.id)}
                  className={`w-full h-20 rounded-lg border text-left p-2.5 flex flex-col justify-between transition-all duration-100 ${
                    captureTargetMode
                      ? 'border-[#E05A2B] bg-[#E05A2B]/10 animate-none'
                      : firing
                        ? 'border-[#E05A2B] bg-[#E05A2B] text-white scale-[0.97]'
                        : 'border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-white/[0.04] hover:border-neutral-400 dark:hover:border-white/25 text-neutral-900 dark:text-neutral-100'
                  }`}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className="text-[11px] font-mono opacity-60">{pad.shortcut}</span>
                    <span className="text-[10px] font-mono tabular-nums opacity-60">
                      {pad.duration.toFixed(1)}s
                    </span>
                  </div>
                  <div className="text-xs font-semibold truncate">{pad.name}</div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    uploadTargetPadRef.current = pad.id;
                    sampleUploadInputRef.current?.click();
                  }}
                  title={`Load audio file to ${pad.name}`}
                  className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 p-1 rounded bg-white/90 dark:bg-neutral-900/90 text-neutral-600 dark:text-neutral-300 hover:text-[#E05A2B] transition-opacity"
                >
                  <Upload className="w-3 h-3" />
                </button>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
