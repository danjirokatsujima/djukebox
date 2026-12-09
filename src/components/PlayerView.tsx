import {
  FolderPlus,
  ListMusic,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import type {
  Playlist,
  RepeatMode,
  Track,
  VisualizerEffectId,
  VisualizerParams,
  VisualizerPreset,
} from '../types/music';
import { CoverArtwork } from './CoverArtwork';
import { LyricsPanel } from './LyricsPanel';
import { VisualizerPanel } from './VisualizerPanel';

interface PlayerViewProps {
  isDark: boolean;
  isActiveTab: boolean;
  tracks: Track[];
  playlists: Playlist[];
  activeTrack: Track | null;
  activePlaylistId: string | null;
  queueFilter: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  volume: number;
  shuffle: boolean;
  repeatMode: RepeatMode;
  lyricsLoading: boolean;
  coverLoadingId: string | null;
  activeEffect: VisualizerEffectId;
  activeParams: VisualizerParams;
  presets: VisualizerPreset[];
  selectedPresetId: string;
  vizControlsOpen: boolean;
  onSelectTrack: (trackId: string, playlistId?: string | null) => void;
  onChangeQueueFilter: (filter: string) => void;
  onTogglePlay: () => void;
  onPrev: () => void;
  onNext: () => void;
  onSeek: (time: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onSearchLyrics: (trackId: string, artist: string, title: string, album: string) => void;
  onAdjustLyricsOffset: (trackId: string, offsetSeconds: number) => void;
  onRefreshCoverArt: (trackId: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onTriggerUploadFiles: () => void;
  onTriggerUploadFolder: () => void;
  onToggleVizControls: () => void;
  onSelectEffect: (effect: VisualizerEffectId) => void;
  onUpdateParams: (patch: Partial<VisualizerParams>) => void;
  onApplyPreset: (preset: VisualizerPreset) => void;
  onSavePreset: (name: string) => void;
  onDeletePreset: (id: string) => void;
}

function formatTime(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function PlayerView({
  isDark,
  isActiveTab,
  tracks,
  playlists,
  activeTrack,
  activePlaylistId,
  queueFilter,
  isPlaying,
  currentTime,
  duration,
  volume,
  shuffle,
  repeatMode,
  lyricsLoading,
  coverLoadingId,
  activeEffect,
  activeParams,
  presets,
  selectedPresetId,
  vizControlsOpen,
  onSelectTrack,
  onChangeQueueFilter,
  onTogglePlay,
  onPrev,
  onNext,
  onSeek,
  onVolumeChange,
  onToggleShuffle,
  onCycleRepeat,
  onSearchLyrics,
  onAdjustLyricsOffset,
  onRefreshCoverArt,
  onAddTrackToPlaylist,
  onTriggerUploadFiles,
  onTriggerUploadFolder,
  onToggleVizControls,
  onSelectEffect,
  onUpdateParams,
  onApplyPreset,
  onSavePreset,
  onDeletePreset,
}: PlayerViewProps) {
  const [playlistMenuTrackId, setPlaylistMenuTrackId] = useState<string | null>(null);

  const trackMap = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const activePlaylist = activePlaylistId
    ? playlists.find((p) => p.id === activePlaylistId) || null
    : null;

  const selectedQueuePlaylist =
    queueFilter !== 'all' ? playlists.find((p) => p.id === queueFilter) || null : null;

  const visibleTracks = selectedQueuePlaylist
    ? selectedQueuePlaylist.trackIds
        .map((id) => trackMap.get(id))
        .filter((t): t is Track => Boolean(t))
    : tracks;

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden thin-scroll">
      <div className="max-w-[1440px] mx-auto px-3 sm:px-6 py-4 sm:py-5 flex flex-col md:grid md:grid-cols-2 lg:grid-cols-[1fr_410px] xl:grid-cols-[1fr_440px] lg:grid-rows-[auto_minmax(0,1fr)] lg:h-full gap-4 sm:gap-5">
        {/* 1. Hero Now-Playing Card (Main Player Block) */}
        <div className="order-1 md:col-span-2 lg:col-span-1 lg:col-start-1 lg:row-start-1 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 sm:p-5 flex flex-col gap-4 sm:gap-5 shrink-0">
          <div className="flex flex-col md:flex-row gap-4 sm:gap-6 items-stretch">
            {/* Pure Cover Art Box (Detached from Visualizer) */}
            <div className="relative w-52 sm:w-60 md:w-56 lg:w-64 mx-auto md:mx-0 aspect-square shrink-0 rounded-xl overflow-hidden bg-neutral-100 dark:bg-[#090A0D] border border-neutral-200 dark:border-white/10">
              <CoverArtwork
                coverUrl={activeTrack?.coverUrl || null}
                title={activeTrack?.title || 'Djukebox'}
                artist={activeTrack?.artist}
                sizeClass="w-full h-full"
                roundedClass="rounded-none"
              />
            </div>

            {/* Track Info & Scrubber */}
            <div className="flex-1 min-w-0 flex flex-col justify-between gap-4">
              <div>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-neutral-950 dark:text-white truncate text-balance">
                      {activeTrack ? activeTrack.title : 'Drop Local Audio to Begin'}
                    </h1>
                    <p className="text-sm sm:text-base text-neutral-600 dark:text-neutral-300 mt-1 truncate">
                      {activeTrack ? activeTrack.artist : 'MP3, FLAC, WAV, OGG, M4A supported'}
                    </p>
                  </div>

                  {activeTrack && (
                    <button
                      type="button"
                      disabled={coverLoadingId === activeTrack.id}
                      onClick={() => onRefreshCoverArt(activeTrack.id)}
                      title="Search internet for cover art"
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B] disabled:opacity-60 transition-colors shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${coverLoadingId === activeTrack.id ? 'animate-spin' : ''}`}
                      />
                      <span className="hidden sm:inline">Cover</span>
                    </button>
                  )}
                </div>

                {/* Metadata row */}
                {activeTrack && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 mt-2.5">
                    {activeTrack.album && <span>{activeTrack.album}</span>}
                    {activeTrack.album && <span aria-hidden="true">·</span>}
                    <span className="font-mono tabular-nums">{activeTrack.bpm} BPM</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">Artwork: {activeTrack.coverSource}</span>
                    {activePlaylist && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="text-[#E05A2B] font-medium truncate max-w-[180px]">
                          Playlist: {activePlaylist.name}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>

              {/* Waveform Progress Bar */}
              <div className="space-y-2">
                <div
                  role="slider"
                  aria-label="Seek track"
                  aria-valuemin={0}
                  aria-valuemax={duration || 100}
                  aria-valuenow={currentTime}
                  tabIndex={0}
                  onClick={(e) => {
                    if (!duration) return;
                    const rect = e.currentTarget.getBoundingClientRect();
                    const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                    onSeek(ratio * duration);
                  }}
                  className="relative h-12 rounded-lg bg-neutral-100 dark:bg-[#090A0D] border border-neutral-200 dark:border-white/10 px-2 flex items-center gap-[2px] cursor-pointer overflow-hidden select-none"
                >
                  {(activeTrack?.waveformPeaks || []).map((pk, idx, arr) => {
                    const played = idx / arr.length <= progress;
                    return (
                      <div
                        key={idx}
                        className="flex-1 rounded-full transition-colors"
                        style={{
                          height: `${Math.max(16, pk * 84)}%`,
                          backgroundColor: played ? '#E05A2B' : 'rgba(130, 138, 155, 0.35)',
                        }}
                      />
                    );
                  })}
                </div>

                <div className="flex items-center justify-between text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
                  <span>{formatTime(currentTime)}</span>
                  <span>{formatTime(duration)}</span>
                </div>
              </div>

              {/* Transport Controls */}
              <div className="flex flex-wrap items-center justify-between gap-4 pt-1">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={onToggleShuffle}
                    title="Shuffle"
                    className={`p-2 rounded-lg transition-colors ${
                      shuffle
                        ? 'text-[#E05A2B] bg-[#E05A2B]/12'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    <Shuffle className="w-4 h-4" />
                  </button>

                  <button
                    type="button"
                    onClick={onPrev}
                    title="Previous track"
                    className="p-2 rounded-lg text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors"
                  >
                    <SkipBack className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    onClick={onTogglePlay}
                    title={isPlaying ? 'Pause' : 'Play'}
                    className="w-11 h-11 rounded-full flex items-center justify-center bg-[#E05A2B] text-white hover:bg-[#c94d22] transition-colors shadow-sm"
                  >
                    {isPlaying ? (
                      <Pause className="w-5 h-5" />
                    ) : (
                      <Play className="w-5 h-5 ml-0.5 fill-current" />
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={onNext}
                    title="Next track"
                    className="p-2 rounded-lg text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors"
                  >
                    <SkipForward className="w-5 h-5" />
                  </button>

                  <button
                    type="button"
                    onClick={onCycleRepeat}
                    title={`Repeat: ${repeatMode}`}
                    className={`p-2 rounded-lg transition-colors ${
                      repeatMode !== 'off'
                        ? 'text-[#E05A2B] bg-[#E05A2B]/12'
                        : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white'
                    }`}
                  >
                    {repeatMode === 'one' ? (
                      <Repeat1 className="w-4 h-4" />
                    ) : (
                      <Repeat className="w-4 h-4" />
                    )}
                  </button>
                </div>

                {/* Volume */}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onVolumeChange(volume > 0 ? 0 : 0.85)}
                    title={volume === 0 ? 'Unmute' : 'Mute'}
                    className="p-1.5 text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-white"
                  >
                    {volume === 0 ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                  </button>
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.02}
                    value={volume}
                    onChange={(e) => onVolumeChange(Number(e.target.value))}
                    aria-label="Master volume"
                    className="w-24 dj-range"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>

        {/* 2. Lyrics & Visualization Pair:
             - Mobile (< md): Lyrics then Viz directly below Main Player
             - Tablet (md..lg): Lyrics & Viz side-by-side right below Main Player
             - Desktop (>= lg): Right column stacked vertically (Lyrics top, Viz below) */}
        <div className="order-2 md:col-span-2 lg:col-span-1 lg:col-start-2 lg:row-start-1 lg:row-span-2 flex flex-col md:grid md:grid-cols-2 lg:flex lg:flex-col gap-4 sm:gap-5 lg:h-full lg:min-h-0">
          {/* Dynamic Synced Lyrics */}
          <aside className="h-[380px] sm:h-[400px] md:h-[400px] lg:h-auto lg:flex-1 lg:min-h-0 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 sm:p-5 flex flex-col overflow-hidden">
            <LyricsPanel
              track={activeTrack}
              currentTime={currentTime}
              duration={duration}
              isPlaying={isPlaying}
              loading={lyricsLoading}
              onSeek={onSeek}
              onSearchLyrics={onSearchLyrics}
              onAdjustOffset={onAdjustLyricsOffset}
            />
          </aside>

          {/* Detached Audio Visualizer Box with Optional In-Box Controls */}
          <section className="h-[340px] sm:h-[380px] md:h-[400px] lg:h-auto lg:flex-1 lg:min-h-0 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] flex flex-col overflow-hidden">
            <VisualizerPanel
              isDark={isDark}
              isActiveTab={isActiveTab}
              activeEffect={activeEffect}
              activeParams={activeParams}
              presets={presets}
              selectedPresetId={selectedPresetId}
              controlsOpen={vizControlsOpen}
              onToggleControls={onToggleVizControls}
              onSelectEffect={onSelectEffect}
              onUpdateParams={onUpdateParams}
              onApplyPreset={onApplyPreset}
              onSavePreset={onSavePreset}
              onDeletePreset={onDeletePreset}
            />
          </section>
        </div>

        {/* 3. Up Next & Active Playlist / Library Queue */}
        <div className="order-3 md:col-span-2 lg:col-span-1 lg:col-start-1 lg:row-start-2 h-[340px] sm:h-[380px] lg:h-full lg:min-h-0 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 flex flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-white/10 shrink-0">
            <div className="flex flex-wrap items-center gap-2.5 min-w-0">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <ListMusic className="w-4 h-4 text-[#E05A2B] shrink-0" />
                <span className="truncate">
                  {selectedQueuePlaylist
                    ? `Up Next · ${selectedQueuePlaylist.name}`
                    : 'Up Next & Local Library'}
                </span>
              </h2>
              <select
                value={selectedQueuePlaylist ? selectedQueuePlaylist.id : 'all'}
                onChange={(e) => onChangeQueueFilter(e.target.value)}
                aria-label="Filter queue by playlist"
                className="px-2.5 py-1 text-xs rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-800 dark:text-neutral-200 focus:outline-none focus:border-[#E05A2B]"
              >
                <option value="all" className="bg-white dark:bg-[#14161D]">
                  All Tracks ({tracks.length})
                </option>
                {playlists.map((pl) => {
                  const visibleCount = pl.trackIds.filter((id) => trackMap.has(id)).length;
                  return (
                    <option key={pl.id} value={pl.id} className="bg-white dark:bg-[#14161D]">
                      {pl.name} ({visibleCount})
                      {activePlaylistId === pl.id ? ' · Active' : ''}
                    </option>
                  );
                })}
              </select>

              {activePlaylist && queueFilter !== activePlaylist.id && (
                <button
                  type="button"
                  onClick={() => onChangeQueueFilter(activePlaylist.id)}
                  className="text-[11px] font-medium text-[#E05A2B] hover:underline whitespace-nowrap"
                >
                  Show active playlist
                </button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onTriggerUploadFiles}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-neutral-200 dark:border-white/10 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>Add Files</span>
              </button>
              <button
                type="button"
                onClick={onTriggerUploadFolder}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-neutral-200 dark:border-white/10 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
              >
                <FolderPlus className="w-3.5 h-3.5" />
                <span>Open Folder</span>
              </button>
            </div>
          </div>

          <div className="flex-1 overflow-y-auto thin-scroll mt-2 divide-y divide-neutral-200/70 dark:divide-white/5">
            {visibleTracks.length === 0 ? (
              <div className="h-full min-h-[160px] flex flex-col items-center justify-center text-center px-4">
                <p className="text-xs font-medium text-neutral-600 dark:text-neutral-300">
                  {selectedQueuePlaylist
                    ? `"${selectedQueuePlaylist.name}" has no tracks yet.`
                    : 'No tracks in library yet.'}
                </p>
                {selectedQueuePlaylist && (
                  <button
                    type="button"
                    onClick={() => onChangeQueueFilter('all')}
                    className="mt-2 text-xs font-medium text-[#E05A2B] hover:underline"
                  >
                    Browse All Tracks
                  </button>
                )}
              </div>
            ) : (
              visibleTracks.map((tr, idx) => {
                const current = activeTrack?.id === tr.id;
                return (
                  <div
                    key={`${tr.id}-${idx}`}
                    className={`flex items-center justify-between gap-3 py-2 px-2 rounded-lg transition-colors ${
                      current
                        ? 'bg-[#E05A2B]/8 dark:bg-[#E05A2B]/12'
                        : 'hover:bg-neutral-50 dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onSelectTrack(tr.id, selectedQueuePlaylist ? selectedQueuePlaylist.id : null)
                      }
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <span className="w-5 text-right text-xs font-mono tabular-nums text-neutral-400 shrink-0">
                        {idx + 1}
                      </span>
                      <CoverArtwork
                        coverUrl={tr.coverUrl}
                        title={tr.title}
                        artist={tr.artist}
                        sizeClass="w-9 h-9"
                        roundedClass="rounded-md"
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-sm font-medium truncate ${
                            current ? 'text-[#E05A2B]' : 'text-neutral-900 dark:text-neutral-100'
                          }`}
                        >
                          {tr.title}
                        </div>
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate">
                          {tr.artist}
                          {tr.album ? ` · ${tr.album}` : ''}
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0 relative">
                      {playlists.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPlaylistMenuTrackId(playlistMenuTrackId === tr.id ? null : tr.id)
                          }
                          className="px-2 py-1 text-[11px] font-medium rounded border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B]"
                        >
                          + Playlist
                        </button>
                      )}

                      {playlistMenuTrackId === tr.id && (
                        <div className="absolute right-12 top-7 z-30 w-44 rounded-lg bg-white dark:bg-[#181B24] border border-neutral-200 dark:border-white/15 shadow-lg py-1">
                          {playlists.map((pl) => (
                            <button
                              key={pl.id}
                              type="button"
                              onClick={() => {
                                onAddTrackToPlaylist(pl.id, tr.id);
                                setPlaylistMenuTrackId(null);
                              }}
                              className="w-full text-left px-3 py-1.5 text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 truncate"
                            >
                              {pl.name}
                            </button>
                          ))}
                        </div>
                      )}

                      <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-10 text-right">
                        {formatTime(tr.duration)}
                      </span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
