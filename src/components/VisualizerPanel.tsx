import { Maximize2, Minimize2, Plus, RotateCcw, SlidersHorizontal, Sparkles, Trash2, X } from 'lucide-react';
import { useState } from 'react';
import type { VisualizerEffectId, VisualizerParams, VisualizerPreset } from '../types/music';
import { VisualizerCanvas } from './VisualizerCanvas';

interface VisualizerPanelProps {
  isDark: boolean;
  isActiveTab: boolean;
  activeEffect: VisualizerEffectId;
  activeParams: VisualizerParams;
  presets: VisualizerPreset[];
  selectedPresetId: string;
  controlsOpen: boolean;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onToggleControls: () => void;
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
  { id: 'dendrogram', label: '2D Neural Network' },
  { id: 'rainbow-waveforms', label: '3D Rainbow Waveforms' },
  { id: 'circular-rgb', label: '2D Circular RGB Spectrum' },
];

const COLOR_PAIRS: Array<{ label: string; primary: string; secondary: string }> = [
  { label: 'Ember & Slate', primary: '#E05A2B', secondary: '#94A3B8' },
  { label: 'Phosphor CRT', primary: '#22C55E', secondary: '#38BDF8' },
  { label: 'Cobalt & Ochre Ink', primary: '#1E7BB8', secondary: '#F3C14B' },
  { label: 'Sumi & Magenta', primary: '#3B82F6', secondary: '#EC4899' },
  { label: 'Amber Gold', primary: '#F59E0B', secondary: '#E05A2B' },
  { label: 'Crimson Prism', primary: '#F43F5E', secondary: '#38BDF8' },
];

export function VisualizerPanel({
  isDark,
  isActiveTab,
  activeEffect,
  activeParams,
  presets,
  selectedPresetId,
  controlsOpen,
  isMaximized = false,
  onToggleMaximize,
  onToggleControls,
  onSelectEffect,
  onUpdateParams,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
}: VisualizerPanelProps) {
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');

  const currentPreset = presets.find((p) => p.id === selectedPresetId);
  const activeEffectLabel = EFFECTS.find((e) => e.id === activeEffect)?.label || '3D Ferrofluid';

  return (
    <div className="flex flex-col h-full min-h-0">
      {/* Header Bar */}
      <div className="flex items-center justify-between gap-2 px-4 py-2.5 border-b border-neutral-200 dark:border-white/10 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <Sparkles className="w-4 h-4 text-[#E05A2B] shrink-0" />
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 shrink-0">
            Visualizer
          </h2>
          <span className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
            · {activeEffectLabel}
          </span>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onToggleControls}
            aria-expanded={controlsOpen}
            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors shrink-0 ${
              controlsOpen
                ? 'border-[#E05A2B] bg-[#E05A2B] text-white'
                : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B]'
            }`}
          >
            {controlsOpen ? <X className="w-3.5 h-3.5" /> : <SlidersHorizontal className="w-3.5 h-3.5" />}
            <span>{controlsOpen ? 'Hide Controls' : 'Controls'}</span>
          </button>

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore grid layout (Esc)' : 'Maximize Visualizer'}
              aria-label={isMaximized ? 'Restore grid layout' : 'Maximize Visualizer'}
              className="p-1.5 rounded-md border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B] transition-colors"
            >
              {isMaximized ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Canvas + Optional In-Box Controls Overlay */}
      <div className="relative flex-1 min-h-0 bg-[#F2F2EF] dark:bg-[#090A0D] overflow-hidden">
        <VisualizerCanvas
          effect={activeEffect}
          params={activeParams}
          isDark={isDark}
          interactive={true}
          active={isActiveTab}
        />

        {controlsOpen && (
          <div
            className={`absolute z-20 overflow-y-auto thin-scroll rounded-xl bg-white/95 dark:bg-[#12141A]/95 border border-neutral-200 dark:border-white/15 shadow-xl p-3 space-y-3 ${
              isMaximized
                ? 'inset-x-3 sm:inset-x-auto sm:left-1/2 sm:-translate-x-1/2 sm:w-full sm:max-w-2xl bottom-18 sm:bottom-20 max-h-[calc(100%-5.5rem)]'
                : 'inset-x-2.5 bottom-2.5 max-h-[calc(100%-1.25rem)]'
            }`}
          >
            {/* Effects Selector */}
            <div className="flex flex-wrap items-center gap-1 p-1 rounded-lg bg-neutral-100 dark:bg-white/5">
              {EFFECTS.map((ef) => {
                const active = ef.id === activeEffect;
                return (
                  <button
                    key={ef.id}
                    type="button"
                    onClick={() => onSelectEffect(ef.id)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium whitespace-nowrap transition-colors ${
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

            {/* Parameter Sliders */}
            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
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
                  <span>Speed</span>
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

            {/* Palette, Mode & Presets */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-200 dark:border-white/10">
              <div className="flex flex-wrap items-center gap-1.5">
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
                      className={`w-4.5 h-4.5 rounded-full border transition-transform ${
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

                {activeEffect === 'oscilloscope' ? (
                  <button
                    type="button"
                    onClick={() => onUpdateParams({ xyMode: !activeParams.xyMode })}
                    className={`ml-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors ${
                      activeParams.xyMode
                        ? 'border-[#E05A2B] bg-[#E05A2B]/15 text-[#E05A2B]'
                        : 'border-neutral-300 dark:border-white/15 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    XY Lissajous
                  </button>
                ) : activeEffect !== 'dendrogram' && activeEffect !== 'circular-rgb' ? (
                  <button
                    type="button"
                    onClick={() => onUpdateParams({ autoOrbit: !activeParams.autoOrbit })}
                    className={`ml-1 px-2 py-0.5 text-[11px] font-medium rounded border transition-colors ${
                      activeParams.autoOrbit
                        ? 'border-[#E05A2B] bg-[#E05A2B]/15 text-[#E05A2B]'
                        : 'border-neutral-300 dark:border-white/15 text-neutral-600 dark:text-neutral-300'
                    }`}
                  >
                    Auto Orbit
                  </button>
                ) : null}
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  value={selectedPresetId}
                  onChange={(e) => {
                    const found = presets.find((pr) => pr.id === e.target.value);
                    if (found) onApplyPreset(found);
                  }}
                  aria-label="Visualizer presets"
                  className="px-2 py-1 text-[11px] rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-800 dark:text-neutral-100 focus:outline-none focus:border-[#E05A2B]"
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
                      className="w-24 px-2 py-1 text-[11px] rounded-md bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-white/15 text-neutral-900 dark:text-white focus:outline-none focus:border-[#E05A2B]"
                    />
                    <button
                      type="submit"
                      className="px-2 py-1 text-[11px] font-medium rounded-md bg-[#E05A2B] text-white"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setShowSaveInput(false)}
                      className="px-1.5 py-1 text-[11px] text-neutral-500 hover:text-neutral-900 dark:hover:text-white"
                    >
                      Cancel
                    </button>
                  </form>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => setShowSaveInput(true)}
                      title="Save preset"
                      className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border border-neutral-300 dark:border-white/15 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10"
                    >
                      <Plus className="w-3 h-3" />
                      <span>Save</span>
                    </button>

                    {currentPreset && (
                      <button
                        type="button"
                        onClick={() => onApplyPreset(currentPreset)}
                        title="Reset to preset defaults"
                        className="p-1 rounded-md border border-neutral-300 dark:border-white/15 text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white"
                      >
                        <RotateCcw className="w-3 h-3" />
                      </button>
                    )}

                    {currentPreset && !currentPreset.isBuiltIn && (
                      <button
                        type="button"
                        onClick={() => onDeletePreset(currentPreset.id)}
                        title="Delete custom preset"
                        className="p-1 rounded-md border border-red-500/30 text-red-500 hover:bg-red-500/10"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
