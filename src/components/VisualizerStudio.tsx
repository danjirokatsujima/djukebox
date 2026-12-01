import { ChevronDown, ChevronUp, Pause, Play, Plus, RotateCcw, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { Track, VisualizerEffectId, VisualizerParams, VisualizerPreset } from '../types/music';
import { VisualizerCanvas } from './VisualizerCanvas';

interface VisualizerStudioProps {
  isDark: boolean;
  currentTrack: Track | null;
  isPlaying: boolean;
  onTogglePlay: () => void;
  activeEffect: VisualizerEffectId;
  activeParams: VisualizerParams;
  presets: VisualizerPreset[];
  selectedPresetId: string;
  onSelectEffect: (effect: VisualizerEffectId) => void;
  onUpdateParams: (patch: Partial<VisualizerParams>) => void;
  onApplyPreset: (preset: VisualizerPreset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
}

const EFFECTS: Array<{ id: VisualizerEffectId; label: string }> = [
  { id: 'iron-slime', label: '3D Ferrofluid' },
  { id: 'oscilloscope', label: '2D Oscilloscope' },
  { id: 'ink-water', label: '3D Ink-in-Water' },
  { id: 'dendrogram', label: '2D Pulsing-Node Neural Network' },
  { id: 'rainbow-waveforms', label: '3D Rainbow Waveforms' },
];

const COLOR_PAIRS: Array<{ label: string; primary: string; secondary: string }> = [
  { label: 'Ember & Slate', primary: '#E05A2B', secondary: '#94A3B8' },
  { label: 'Phosphor CRT', primary: '#22C55E', secondary: '#38BDF8' },
  { label: 'Cobalt & Ochre Ink', primary: '#1E7BB8', secondary: '#F3C14B' },
  { label: 'Sumi & Magenta', primary: '#3B82F6', secondary: '#EC4899' },
  { label: 'Amber Gold', primary: '#F59E0B', secondary: '#E05A2B' },
  { label: 'Crimson Prism', primary: '#F43F5E', secondary: '#38BDF8' },
];

export function VisualizerStudio({
  isDark,
  currentTrack,
  isPlaying,
  onTogglePlay,
  activeEffect,
  activeParams,
  presets,
  selectedPresetId,
  onSelectEffect,
  onUpdateParams,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
}: VisualizerStudioProps) {
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key.toLowerCase() === 'h') {
        setDockCollapsed((c) => !c);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const currentPreset = presets.find((p) => p.id === selectedPresetId);

  return (
    <div className="relative w-full h-full min-h-[360px] overflow-hidden bg-[#F2F2EF] dark:bg-[#090A0D]">
      {/* Full-viewport 3D/2D WebGL Canvas */}
      <VisualizerCanvas effect={activeEffect} params={activeParams} isDark={isDark} />

      {/* Minimal Top-Left Now Playing Overlay (solid/rgba without backdrop-filter over WebGL) */}
      <div className="absolute top-3 left-3 sm:top-4 sm:left-4 z-10 flex items-center gap-3 px-3 sm:px-3.5 py-2 rounded-lg bg-white/90 dark:bg-[#12141A]/90 border border-neutral-200 dark:border-white/10 shadow-sm max-w-[calc(100vw-1.5rem)] sm:max-w-[340px]">
        <button
          type="button"
          onClick={onTogglePlay}
          className="w-8 h-8 rounded-full flex items-center justify-center bg-[#E05A2B] text-white hover:bg-[#c94d22] transition-colors shrink-0"
          aria-label={isPlaying ? 'Pause' : 'Play'}
        >
          {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 ml-0.5" />}
        </button>
        <div className="min-w-0">
          <div className="text-xs font-semibold text-neutral-900 dark:text-neutral-100 truncate">
            {currentTrack ? currentTrack.title : 'No Track Active'}
          </div>
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400 truncate">
            {currentTrack ? `${currentTrack.artist} · ${EFFECTS.find((e) => e.id === activeEffect)?.label}` : 'Select a track to drive audio reactivity'}
          </div>
        </div>
      </div>

      {/* Collapsible Unified Bottom Control Dock */}
      <div
        className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-20 w-[min(960px,95vw)] transition-transform duration-200 ease-out ${
          dockCollapsed ? 'translate-y-[calc(100%-30px)]' : 'translate-y-0'
        }`}
      >
        {/* Collapse Toggle Tab */}
        <div className="flex justify-center mb-1.5">
          <button
            type="button"
            onClick={() => setDockCollapsed((c) => !c)}
            className="flex items-center gap-1.5 px-3 py-1 rounded-md text-[11px] font-medium bg-white/95 dark:bg-[#14161D]/95 text-neutral-700 dark:text-neutral-300 border border-neutral-200 dark:border-white/10 shadow-sm hover:text-neutral-950 dark:hover:text-white transition-colors"
          >
            {dockCollapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Show Controls</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Hide Controls</span>
              </>
            )}
          </button>
        </div>

        {/* Dock Body (no backdrop-filter over WebGL) */}
        <div className="rounded-xl bg-white/95 dark:bg-[#12141A]/95 border border-neutral-200 dark:border-white/10 shadow-lg p-3 sm:p-4 space-y-3 sm:space-y-3.5 max-h-[54vh] overflow-y-auto thin-scroll">
          {/* Row 1: 5 Visualizer Effects */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-white/5">
              {EFFECTS.map((ef) => {
                const active = ef.id === activeEffect;
                return (
                  <button
                    key={ef.id}
                    type="button"
                    onClick={() => onSelectEffect(ef.id)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                      active
                        ? 'bg-white dark:bg-[#1F232E] text-neutral-950 dark:text-white shadow-sm'
                        : 'text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                    }`}
                  >
                    {ef.label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Row 2: Parameter Sliders */}
          <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-6 gap-3">
            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>Reactivity</span>
                <span className="font-mono tabular-nums">{activeParams.sensitivity.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={2.4}
                step={0.05}
                value={activeParams.sensitivity}
                onChange={(e) => onUpdateParams({ sensitivity: Number(e.target.value) })}
                className="w-full dj-range"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>Smoothing</span>
                <span className="font-mono tabular-nums">{activeParams.smoothing.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={0.94}
                step={0.02}
                value={activeParams.smoothing}
                onChange={(e) => onUpdateParams({ smoothing: Number(e.target.value) })}
                className="w-full dj-range"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>Motion Speed</span>
                <span className="font-mono tabular-nums">{activeParams.speed.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.2}
                max={2.4}
                step={0.05}
                value={activeParams.speed}
                onChange={(e) => onUpdateParams({ speed: Number(e.target.value) })}
                className="w-full dj-range"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>Complexity</span>
                <span className="font-mono tabular-nums">{activeParams.complexity.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.3}
                max={1.5}
                step={0.05}
                value={activeParams.complexity}
                onChange={(e) => onUpdateParams({ complexity: Number(e.target.value) })}
                className="w-full dj-range"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>Luminance</span>
                <span className="font-mono tabular-nums">{activeParams.glow.toFixed(2)}</span>
              </div>
              <input
                type="range"
                min={0.1}
                max={1.5}
                step={0.05}
                value={activeParams.glow}
                onChange={(e) => onUpdateParams({ glow: Number(e.target.value) })}
                className="w-full dj-range"
              />
            </label>

            <label className="block space-y-1">
              <div className="flex justify-between text-[11px] text-neutral-600 dark:text-neutral-400">
                <span>Zoom</span>
                <span className="font-mono tabular-nums">{activeParams.zoom.toFixed(2)}x</span>
              </div>
              <input
                type="range"
                min={0.65}
                max={1.55}
                step={0.05}
                value={activeParams.zoom}
                onChange={(e) => onUpdateParams({ zoom: Number(e.target.value) })}
                className="w-full dj-range"
              />
            </label>
          </div>

          {/* Row 3: Palette, Camera/XY Toggle, and Custom Presets */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-neutral-200 dark:border-white/10">
            <div className="flex items-center gap-2">
              <span className="text-[11px] text-neutral-500 dark:text-neutral-400">Palette</span>
              <div className="flex items-center gap-1.5">
                {COLOR_PAIRS.map((pair) => {
                  const selected =
                    activeParams.primaryColor.toLowerCase() === pair.primary.toLowerCase() &&
                    activeParams.secondaryColor.toLowerCase() === pair.secondary.toLowerCase();
                  return (
                    <button
                      key={pair.label}
                      type="button"
                      title={pair.label}
                      onClick={() =>
                        onUpdateParams({ primaryColor: pair.primary, secondaryColor: pair.secondary })
                      }
                      className={`w-5 h-5 rounded-full border transition-transform ${
                        selected ? 'scale-110 ring-2 ring-[#E05A2B] border-white' : 'border-neutral-400/40'
                      }`}
                      style={{
                        background: `linear-gradient(135deg, ${pair.primary} 50%, ${pair.secondary} 50%)`,
                      }}
                    />
                  );
                })}
                <input
                  type="color"
                  aria-label="Primary color"
                  value={activeParams.primaryColor}
                  onChange={(e) => onUpdateParams({ primaryColor: e.target.value })}
                  className="w-5 h-5 rounded cursor-pointer border-0 bg-transparent p-0"
                />
              </div>

              {activeEffect === 'oscilloscope' ? (
                <button
                  type="button"
                  onClick={() => onUpdateParams({ xyMode: !activeParams.xyMode })}
                  className={`ml-2 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                    activeParams.xyMode
                      ? 'border-[#E05A2B] bg-[#E05A2B]/15 text-[#E05A2B]'
                      : 'border-neutral-300 dark:border-white/15 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  XY Lissajous
                </button>
              ) : activeEffect !== 'dendrogram' ? (
                <button
                  type="button"
                  onClick={() => onUpdateParams({ autoOrbit: !activeParams.autoOrbit })}
                  className={`ml-2 px-2.5 py-1 text-[11px] font-medium rounded-md border transition-colors ${
                    activeParams.autoOrbit
                      ? 'border-[#E05A2B] bg-[#E05A2B]/15 text-[#E05A2B]'
                      : 'border-neutral-300 dark:border-white/15 text-neutral-600 dark:text-neutral-300'
                  }`}
                >
                  Auto Orbit
                </button>
              ) : null}
            </div>

            {/* Presets Bar */}
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={selectedPresetId}
                onChange={(e) => {
                  const found = presets.find((pr) => pr.id === e.target.value);
                  if (found) onApplyPreset(found);
                }}
                aria-label="Visualizer presets"
                className="px-2.5 py-1.5 text-xs rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-800 dark:text-neutral-100 focus:outline-none focus:border-[#E05A2B]"
              >
                {presets.map((pr) => (
                  <option key={pr.id} value={pr.id} className="bg-white dark:bg-[#14161D]">
                    {pr.name} {pr.isBuiltIn ? '' : '(Custom)'}
                  </option>
                ))}
              </select>

              {showSaveInput ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (newPresetName.trim()) {
                      onSavePreset(newPresetName.trim());
                      setNewPresetName('');
                      setShowSaveInput(false);
                    }
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    type="text"
                    value={newPresetName}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    placeholder="Preset name..."
                    autoFocus
                    className="w-32 px-2 py-1 text-xs rounded-md bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-white/15 text-neutral-900 dark:text-white focus:outline-none focus:border-[#E05A2B]"
                  />
                  <button
                    type="submit"
                    className="px-2.5 py-1 text-xs font-medium rounded-md bg-[#E05A2B] text-white hover:bg-[#c94d22]"
                  >
                    Save
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowSaveInput(false)}
                    className="px-2 py-1 text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                  >
                    Cancel
                  </button>
                </form>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={() => setShowSaveInput(true)}
                    className="flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border border-neutral-300 dark:border-white/15 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Save Preset</span>
                  </button>

                  {currentPreset && (
                    <button
                      type="button"
                      onClick={() => onApplyPreset(currentPreset)}
                      title="Reset to preset defaults"
                      className="p-1.5 rounded-md border border-neutral-300 dark:border-white/15 text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  )}

                  {currentPreset && !currentPreset.isBuiltIn && (
                    <button
                      type="button"
                      onClick={() => onDeletePreset(currentPreset.id)}
                      title="Delete custom preset"
                      className="p-1.5 rounded-md border border-red-500/30 text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
