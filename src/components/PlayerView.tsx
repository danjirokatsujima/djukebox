import {
  FolderPlus,
  Image as ImageIcon,
  ListMusic,
  Pause,
  Play,
  RefreshCw,
  Repeat,
  Repeat1,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Upload,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useState } from 'react';
import type { Playlist, RepeatMode, Track, VisualizerEffectId, VisualizerParams } from '../types/music';
import { CoverArtwork } from './CoverArtwork';
import { LyricsPanel } from './LyricsPanel';
import { VisualizerCanvas } from './VisualizerCanvas';

interface PlayerViewProps {
  isDark: boolean;
  tracks: Track[];
  playlists: Playlist[];
  activeTrack: Track | null;
  activePlaylistId: string | null;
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
  onSelectTrack: (trackId: string, playlistId?: string | null) => void;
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
  onOpenVisualizer: () => void;
}

function formatTime(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function PlayerView({
  isDark,
  tracks,
  playlists,
  activeTrack,
  activePlaylistId,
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
  onSelectTrack,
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
  onOpenVisualizer,
}: PlayerViewProps) {
  const [stageMode, setStageMode] = useState<'artwork' | 'visualizer'>('artwork');
  const [queueFilter, setQueueFilter] = useState<string>('all');
  const [playlistMenuTrackId, setPlaylistMenuTrackId] = useState<string | null>(null);

  const visibleTracks =
    queueFilter === 'all'
      ? tracks
      : (() => {
          const pl = playlists.find((p) => p.id === queueFilter);
          if (!pl) return tracks;
          const map = new Map(tracks.map((t) => [t.id, t]));
          return pl.trackIds.map((id) => map.get(id)).filter((t): t is Track => Boolean(t));
        })();

  const progress = duration > 0 ? Math.min(1, currentTime / duration) : 0;

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden thin-scroll">
      <div className="max-w-[1380px] mx-auto px-3 sm:px-6 py-4 sm:py-5 flex flex-col lg:h-full lg:grid lg:grid-cols-[1fr_380px] lg:grid-rows-[auto_minmax(0,1fr)] gap-4 sm:gap-5">
        {/* 1. Hero Now-Playing Card (Main Player Block) */}
        <div className="order-1 lg:order-none lg:col-start-1 lg:row-start-1 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 sm:p-5 flex flex-col gap-4 sm:gap-5 shrink-0">
          <div className="flex flex-col md:flex-row gap-4 sm:gap-6 items-stretch">
              {/* Stage Visual: Cover Art or Embedded Live Visualizer */}
              <div className="relative w-52 sm:w-60 md:w-60 lg:w-72 mx-auto md:mx-0 aspect-square shrink-0 rounded-xl overflow-hidden bg-neutral-100 dark:bg-[#090A0D] border border-neutral-200 dark:border-white/10">
              {stageMode === 'visualizer' ? (
                <VisualizerCanvas
                  effect={activeEffect}
                  params={activeParams}
                  isDark={isDark}
                  interactive={false}
                />
              ) : (
                <CoverArtwork
                  coverUrl={activeTrack?.coverUrl || null}
                  title={activeTrack?.title || 'Djukebox'}
                  artist={activeTrack?.artist}
                  sizeClass="w-full h-full"
                  roundedClass="rounded-none"
                />
              )}

              {/* Subtle Stage Switcher */}
              <div className="absolute bottom-2.5 right-2.5 flex items-center gap-1 p-1 rounded-lg bg-white/90 dark:bg-[#12141A]/90 border border-neutral-200 dark:border-white/10 shadow-sm">
                <button
                  type="button"
                  onClick={() => setStageMode('artwork')}
                  title="Show cover art"
                  className={`p-1.5 rounded-md transition-colors ${
                    stageMode === 'artwork'
                      ? 'bg-[#E05A2B] text-white'
                      : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setStageMode('visualizer')}
                  title="Show live visualizer"
                  className={`p-1.5 rounded-md transition-colors ${
                    stageMode === 'visualizer'
                      ? 'bg-[#E05A2B] text-white'
                      : 'text-neutral-600 dark:text-neutral-300 hover:text-neutral-950 dark:hover:text-white'
                  }`}
                >
                  <Sparkles className="w-3.5 h-3.5" />
                </button>
              </div>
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
                      onClick={() => onRefreshCoverArt(activeTrack.id)}
                      title="Search internet for cover art"
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B] transition-colors shrink-0"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 ${coverLoadingId === activeTrack.id ? 'animate-spin' : ''}`}
                      />
                      <span className="hidden sm:inline">Cover</span>
                    </button>
                  )}
                </div>

                {/* Unboxed metadata row */}
                {activeTrack && (
                  <div className="flex flex-wrap items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 mt-2.5">
                    {activeTrack.album && <span>{activeTrack.album}</span>}
                    {activeTrack.album && <span aria-hidden="true">·</span>}
                    <span className="font-mono tabular-nums">{activeTrack.bpm} BPM</span>
                    <span aria-hidden="true">·</span>
                    <span className="capitalize">Artwork: {activeTrack.coverSource}</span>
                    {stageMode === 'visualizer' && (
                      <>
                        <span aria-hidden="true">·</span>
                        <button
                          type="button"
                          onClick={onOpenVisualizer}
                          className="text-[#E05A2B] hover:underline font-medium"
                        >
                          Open Full Visualizer
                        </button>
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
                          backgroundColor: played
                            ? '#E05A2B'
                            : 'rgba(130, 138, 155, 0.35)',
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
                    {volume === 0 ? <VolumeX className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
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

        {/* 3. Library & Queue List (Third on mobile/tablet; bottom-left on desktop) */}
        <div className="order-3 lg:order-none lg:col-start-1 lg:row-start-2 h-[340px] sm:h-[380px] lg:h-full lg:min-h-0 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 flex flex-col overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-neutral-200 dark:border-white/10 shrink-0">
            <div className="flex items-center gap-3">
              <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 flex items-center gap-2">
                <ListMusic className="w-4 h-4 text-[#E05A2B]" />
                <span>Up Next & Local Library</span>
              </h2>
              <select
                value={queueFilter}
                onChange={(e) => setQueueFilter(e.target.value)}
                aria-label="Filter queue by playlist"
                className="px-2.5 py-1 text-xs rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-800 dark:text-neutral-200 focus:outline-none focus:border-[#E05A2B]"
              >
                <option value="all" className="bg-white dark:bg-[#14161D]">
                  All Tracks ({tracks.length})
                </option>
                {playlists.map((pl) => (
                  <option key={pl.id} value={pl.id} className="bg-white dark:bg-[#14161D]">
                    {pl.name} ({pl.trackIds.length})
                  </option>
                ))}
              </select>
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
            {visibleTracks.map((tr, idx) => {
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
                      onSelectTrack(tr.id, queueFilter === 'all' ? null : queueFilter)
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
                          setPlaylistMenuTrackId(
                            playlistMenuTrackId === tr.id ? null : tr.id,
                          )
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
            })}
          </div>
        </div>

        {/* 2. Dynamic Synced Lyrics (Right below main player on mobile/tablet; right column on desktop) */}
        <aside className="order-2 lg:order-none lg:col-start-2 lg:row-start-1 lg:row-span-2 rounded-xl border border-neutral-200 dark:border-white/10 bg-white dark:bg-[#111319] p-4 sm:p-5 h-[420px] sm:h-[460px] lg:h-full lg:min-h-0 flex flex-col overflow-hidden">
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
      </div>
    </div>
  );
}
