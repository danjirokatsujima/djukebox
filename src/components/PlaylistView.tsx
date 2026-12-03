import { ArrowDown, ArrowUp, Eye, EyeOff, FolderPlus, ListMusic, Play, Plus, Search, Trash2, Upload } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import type { Playlist, Track } from '../types/music';
import {
  loadPersistedPlaylistsTabState,
  savePersistedPlaylistsTabState,
} from '../utils/storage';
import { CoverArtwork } from './CoverArtwork';

interface PlaylistViewProps {
  tracks: Track[];
  playlists: Playlist[];
  hydrated: boolean;
  hideSamples: boolean;
  onToggleHideSamples: () => void;
  activeTrackId: string | null;
  activePlaylistId: string | null;
  isPlaying: boolean;
  onPlayTrack: (trackId: string, playlistId?: string | null) => void;
  onCreatePlaylist: (name: string) => string;
  onRenamePlaylist: (id: string, name: string) => void;
  onDeletePlaylist: (id: string) => void;
  onAddTrackToPlaylist: (playlistId: string, trackId: string) => void;
  onRemoveTrackFromPlaylist: (playlistId: string, index: number) => void;
  onMoveTrackInPlaylist: (playlistId: string, fromIdx: number, toIdx: number) => void;
  onRemoveLibraryTrack: (trackId: string) => void;
  onTriggerUploadFiles: () => void;
  onTriggerUploadFolder: () => void;
}

function formatDuration(sec: number): string {
  if (!sec || !Number.isFinite(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}

export function PlaylistView({
  tracks,
  playlists,
  hydrated,
  hideSamples,
  onToggleHideSamples,
  activeTrackId,
  activePlaylistId,
  onPlayTrack,
  onCreatePlaylist,
  onRenamePlaylist,
  onDeletePlaylist,
  onAddTrackToPlaylist,
  onRemoveTrackFromPlaylist,
  onMoveTrackInPlaylist,
  onRemoveLibraryTrack,
  onTriggerUploadFiles,
  onTriggerUploadFolder,
}: PlaylistViewProps) {
  const [selectedPlaylistId, setSelectedPlaylistId] = useState<string>(
    () => loadPersistedPlaylistsTabState().selectedPlaylistId || 'all',
  );
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [editingName, setEditingName] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState<string>(
    () => loadPersistedPlaylistsTabState().searchQuery || '',
  );
  const [addDropdownTrackId, setAddDropdownTrackId] = useState<string | null>(null);

  useEffect(() => {
    if (!hydrated) return;
    if (selectedPlaylistId !== 'all' && !playlists.some((p) => p.id === selectedPlaylistId)) {
      setSelectedPlaylistId('all');
    }
  }, [hydrated, playlists, selectedPlaylistId]);

  useEffect(() => {
    savePersistedPlaylistsTabState({
      selectedPlaylistId,
      searchQuery,
      hideSamples,
    });
  }, [selectedPlaylistId, searchQuery, hideSamples]);

  const trackMap = useMemo(() => new Map(tracks.map((t) => [t.id, t])), [tracks]);

  const currentPlaylist =
    selectedPlaylistId === 'all' ? null : playlists.find((p) => p.id === selectedPlaylistId) || null;

  const hasDemoTracks = useMemo(() => tracks.some((t) => Boolean(t.isDemo)), [tracks]);

  const allTracksCount = useMemo(
    () => (hideSamples ? tracks.filter((t) => !t.isDemo).length : tracks.length),
    [tracks, hideSamples],
  );

  const displayedItems = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!currentPlaylist) {
      return tracks
        .filter((t) => {
          if (hideSamples && t.isDemo) return false;
          if (!q) return true;
          return (
            t.title.toLowerCase().includes(q) ||
            t.artist.toLowerCase().includes(q) ||
            t.album.toLowerCase().includes(q)
          );
        })
        .map((track, idx) => ({ track, playlistIndex: idx }));
    }

    const items: Array<{ track: Track; playlistIndex: number }> = [];
    currentPlaylist.trackIds.forEach((tid, idx) => {
      const tr = trackMap.get(tid);
      if (!tr) return;
      if (hideSamples && tr.isDemo) return;
      if (
        !q ||
        tr.title.toLowerCase().includes(q) ||
        tr.artist.toLowerCase().includes(q) ||
        tr.album.toLowerCase().includes(q)
      ) {
        items.push({ track: tr, playlistIndex: idx });
      }
    });
    return items;
  }, [currentPlaylist, tracks, trackMap, searchQuery, hideSamples]);

  const totalDuration = useMemo(() => {
    return displayedItems.reduce((acc, item) => acc + (item.track.duration || 0), 0);
  }, [displayedItems]);

  return (
    <div className="h-full overflow-y-auto lg:overflow-hidden thin-scroll">
      <div className="max-w-[1320px] mx-auto px-3 sm:px-6 py-4 sm:py-6 flex flex-col lg:h-full lg:grid lg:grid-cols-[280px_1fr] gap-5 lg:gap-6">
        {/* Left Sidebar: Library + Custom Playlists */}
        <aside className="flex flex-col border border-neutral-200 dark:border-white/10 rounded-xl bg-white dark:bg-[#111319] p-4 max-h-[300px] lg:max-h-none lg:h-full lg:min-h-0">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100">Collections</h2>
          <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400">
            {playlists.length} saved
          </span>
        </div>

        <button
          type="button"
          onClick={() => {
            setSelectedPlaylistId('all');
            setEditingName(null);
          }}
          className={`w-full flex items-center justify-between px-3 py-2.5 rounded-lg text-sm font-medium transition-colors mb-3 ${
            selectedPlaylistId === 'all'
              ? 'bg-[#E05A2B]/12 text-[#E05A2B]'
              : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5'
          }`}
        >
          <span className="flex items-center gap-2.5 truncate">
            <ListMusic className="w-4 h-4 shrink-0" />
            <span>All Local Tracks</span>
          </span>
          <span className="text-xs font-mono tabular-nums opacity-75">{allTracksCount}</span>
        </button>

        {/* Create new playlist */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (!newPlaylistName.trim()) return;
            const createdId = onCreatePlaylist(newPlaylistName.trim());
            setSelectedPlaylistId(createdId);
            setNewPlaylistName('');
          }}
          className="flex items-center gap-1.5 mb-3 pb-3 border-b border-neutral-200 dark:border-white/10"
        >
          <input
            type="text"
            value={newPlaylistName}
            onChange={(e) => setNewPlaylistName(e.target.value)}
            placeholder="New playlist name..."
            className="flex-1 min-w-0 px-2.5 py-1.5 text-xs rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#E05A2B]"
          />
          <button
            type="submit"
            title="Create playlist"
            className="px-2.5 py-1.5 rounded-md bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-medium hover:opacity-90 transition-opacity shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
          </button>
        </form>

        {/* Playlists List */}
        <div className="flex-1 overflow-y-auto thin-scroll space-y-1">
          {playlists.length === 0 ? (
            <p className="text-xs text-neutral-500 dark:text-neutral-400 px-2 py-4 text-center">
              Create a custom playlist above to organize your tracks.
            </p>
          ) : (
            playlists.map((pl) => {
              const active = selectedPlaylistId === pl.id;
              return (
                <button
                  key={pl.id}
                  type="button"
                  onClick={() => {
                    setSelectedPlaylistId(pl.id);
                    setEditingName(null);
                  }}
                  className={`w-full flex items-center justify-between px-3 py-2 rounded-lg text-sm transition-colors ${
                    active
                      ? 'bg-[#E05A2B]/12 text-[#E05A2B] font-medium'
                      : 'text-neutral-700 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/5'
                  }`}
                >
                  <span className="truncate">{pl.name}</span>
                  <span className="text-xs font-mono tabular-nums opacity-70 ml-2 shrink-0">
                    {pl.trackIds.length}
                  </span>
                </button>
              );
            })
          )}
        </div>

        {/* Import Shortcuts */}
        <div className="pt-3 mt-3 border-t border-neutral-200 dark:border-white/10 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={onTriggerUploadFiles}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium border border-neutral-200 dark:border-white/10 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Files</span>
          </button>
          <button
            type="button"
            onClick={onTriggerUploadFolder}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-lg text-xs font-medium border border-neutral-200 dark:border-white/10 text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/5 transition-colors"
          >
            <FolderPlus className="w-3.5 h-3.5" />
            <span>Folder</span>
          </button>
        </div>
      </aside>

      {/* Right Content: Selected Playlist or All Library */}
      <section className="flex flex-col border border-neutral-200 dark:border-white/10 rounded-xl bg-white dark:bg-[#111319] p-4 sm:p-5 min-h-[420px] lg:min-h-0 lg:h-full">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 pb-4 border-b border-neutral-200 dark:border-white/10">
          <div className="min-w-0">
            {currentPlaylist && editingName !== null ? (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  if (editingName.trim()) {
                    onRenamePlaylist(currentPlaylist.id, editingName.trim());
                  }
                  setEditingName(null);
                }}
                className="flex items-center gap-2"
              >
                <input
                  type="text"
                  value={editingName}
                  onChange={(e) => setEditingName(e.target.value)}
                  autoFocus
                  className="px-2.5 py-1 text-lg font-semibold rounded-md bg-neutral-100 dark:bg-white/5 border border-neutral-300 dark:border-white/15 text-neutral-900 dark:text-white focus:outline-none focus:border-[#E05A2B]"
                />
                <button
                  type="submit"
                  className="px-3 py-1.5 text-xs font-medium rounded-md bg-[#E05A2B] text-white"
                >
                  Save
                </button>
              </form>
            ) : (
              <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                <h1 className="text-xl font-bold text-neutral-950 dark:text-white truncate">
                  {currentPlaylist ? currentPlaylist.name : 'All Local Tracks'}
                </h1>
                {currentPlaylist ? (
                  <button
                    type="button"
                    onClick={() => setEditingName(currentPlaylist.name)}
                    className="text-xs text-neutral-500 hover:text-neutral-900 dark:hover:text-white underline underline-offset-2"
                  >
                    Rename
                  </button>
                ) : (
                  hasDemoTracks && (
                    <button
                      type="button"
                      onClick={onToggleHideSamples}
                      aria-pressed={hideSamples}
                      title={
                        hideSamples
                          ? 'Show Djukebox sample tracks'
                          : 'Hide Djukebox sample tracks'
                      }
                      className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-medium border transition-colors shrink-0 ${
                        hideSamples
                          ? 'border-[#E05A2B]/40 bg-[#E05A2B]/12 text-[#E05A2B]'
                          : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B]'
                      }`}
                    >
                      {hideSamples ? (
                        <Eye className="w-3.5 h-3.5" />
                      ) : (
                        <EyeOff className="w-3.5 h-3.5" />
                      )}
                      <span>{hideSamples ? 'Samples Hidden' : 'Hide Samples'}</span>
                    </button>
                  )
                )}
              </div>
            )}

            <div className="flex items-center gap-2 text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              <span className="font-mono tabular-nums">{displayedItems.length} tracks</span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">{formatDuration(totalDuration)} total</span>
              {currentPlaylist && activePlaylistId === currentPlaylist.id && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="text-[#E05A2B] font-medium">Playing</span>
                </>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 w-full sm:w-auto">
            <div className="relative flex-1 sm:flex-initial">
              <Search className="w-3.5 h-3.5 text-neutral-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Filter tracks..."
                className="pl-8 pr-3 py-1.5 text-xs rounded-lg bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#E05A2B] w-full sm:w-44"
              />
            </div>

            {displayedItems.length > 0 && (
              <button
                type="button"
                onClick={() =>
                  onPlayTrack(
                    displayedItems[0].track.id,
                    currentPlaylist ? currentPlaylist.id : null,
                  )
                }
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg bg-[#E05A2B] text-white text-xs font-medium hover:bg-[#c94d22] transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-3.5 h-3.5 fill-current" />
                <span>Play All</span>
              </button>
            )}

            {currentPlaylist && (
              <button
                type="button"
                onClick={() => {
                  onDeletePlaylist(currentPlaylist.id);
                  setSelectedPlaylistId('all');
                }}
                title="Delete playlist"
                className="p-2 rounded-lg border border-red-500/25 text-red-500 hover:bg-red-500/10 transition-colors"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Track Table */}
        <div className="flex-1 overflow-y-auto thin-scroll mt-3">
          {displayedItems.length === 0 ? (
            <div className="h-full min-h-[260px] flex flex-col items-center justify-center text-center px-6">
              <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">
                {currentPlaylist
                  ? 'This playlist is empty'
                  : hideSamples && !searchQuery.trim()
                    ? 'Djukebox sample tracks are hidden'
                    : 'No matching tracks'}
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 max-w-sm">
                {currentPlaylist
                  ? 'Switch to All Local Tracks and click "+ Playlist" on any song to add it here.'
                  : 'Add local MP3, WAV, FLAC, or OGG files using the Files or Folder buttons.'}
              </p>
              {!currentPlaylist && hideSamples && hasDemoTracks && (
                <button
                  type="button"
                  onClick={onToggleHideSamples}
                  className="mt-3 text-xs font-medium text-[#E05A2B] hover:underline"
                >
                  Show Djukebox sample tracks
                </button>
              )}
            </div>
          ) : (
            <div className="divide-y divide-neutral-200/70 dark:divide-white/5">
              {displayedItems.map(({ track, playlistIndex }, idx) => {
                const isCurrent = track.id === activeTrackId;
                return (
                  <div
                    key={`${track.id}-${playlistIndex}`}
                    className={`group flex items-center justify-between gap-3 py-2.5 px-2 rounded-lg transition-colors ${
                      isCurrent
                        ? 'bg-[#E05A2B]/8 dark:bg-[#E05A2B]/12'
                        : 'hover:bg-neutral-50 dark:hover:bg-white/[0.03]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onPlayTrack(track.id, currentPlaylist ? currentPlaylist.id : null)
                      }
                      className="flex items-center gap-3 min-w-0 flex-1 text-left"
                    >
                      <span className="w-6 text-right text-xs font-mono tabular-nums text-neutral-400 shrink-0">
                        {idx + 1}
                      </span>
                      <CoverArtwork
                        coverUrl={track.coverUrl}
                        title={track.title}
                        artist={track.artist}
                        sizeClass="w-10 h-10"
                        roundedClass="rounded-md"
                      />
                      <div className="min-w-0 flex-1">
                        <div
                          className={`text-sm font-medium truncate ${
                            isCurrent
                              ? 'text-[#E05A2B]'
                              : 'text-neutral-900 dark:text-neutral-100'
                          }`}
                        >
                          {track.title}
                        </div>
                        <div className="text-xs text-neutral-500 dark:text-neutral-400 truncate flex items-center gap-1.5">
                          <span>{track.artist}</span>
                          {track.album && (
                            <>
                              <span aria-hidden="true">·</span>
                              <span className="truncate">{track.album}</span>
                            </>
                          )}
                          <span aria-hidden="true">·</span>
                          <span className="capitalize">Art: {track.coverSource}</span>
                        </div>
                      </div>
                    </button>

                    <div className="flex items-center gap-2 shrink-0">
                      <span className="hidden sm:inline text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-14 text-right">
                        {track.bpm} BPM
                      </span>
                      <span className="text-xs font-mono tabular-nums text-neutral-500 dark:text-neutral-400 w-11 text-right">
                        {formatDuration(track.duration)}
                      </span>

                      {currentPlaylist ? (
                        <div className="flex items-center gap-1">
                          <button
                            type="button"
                            disabled={playlistIndex === 0}
                            onClick={() =>
                              onMoveTrackInPlaylist(
                                currentPlaylist.id,
                                playlistIndex,
                                playlistIndex - 1,
                              )
                            }
                            title="Move up"
                            className="p-1.5 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white disabled:opacity-25"
                          >
                            <ArrowUp className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={playlistIndex === currentPlaylist.trackIds.length - 1}
                            onClick={() =>
                              onMoveTrackInPlaylist(
                                currentPlaylist.id,
                                playlistIndex,
                                playlistIndex + 1,
                              )
                            }
                            title="Move down"
                            className="p-1.5 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white disabled:opacity-25"
                          >
                            <ArrowDown className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              onRemoveTrackFromPlaylist(currentPlaylist.id, playlistIndex)
                            }
                            title="Remove from playlist"
                            className="p-1.5 rounded text-neutral-500 hover:text-red-500"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ) : (
                        <div className="relative flex items-center gap-1">
                          {playlists.length > 0 && (
                            <button
                              type="button"
                              onClick={() =>
                                setAddDropdownTrackId(
                                  addDropdownTrackId === track.id ? null : track.id,
                                )
                              }
                              className="px-2 py-1 text-[11px] font-medium rounded border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B] transition-colors"
                            >
                              + Playlist
                            </button>
                          )}
                          {addDropdownTrackId === track.id && (
                            <div className="absolute right-0 top-8 z-30 w-44 rounded-lg bg-white dark:bg-[#181B24] border border-neutral-200 dark:border-white/15 shadow-lg py-1">
                              {playlists.map((pl) => (
                                <button
                                  key={pl.id}
                                  type="button"
                                  onClick={() => {
                                    onAddTrackToPlaylist(pl.id, track.id);
                                    setAddDropdownTrackId(null);
                                  }}
                                  className="w-full text-left px-3 py-1.5 text-xs text-neutral-800 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-white/10 truncate"
                                >
                                  {pl.name}
                                </button>
                              ))}
                            </div>
                          )}
                          {!track.isDemo && (
                            <button
                              type="button"
                              onClick={() => onRemoveLibraryTrack(track.id)}
                              title="Remove from library"
                              className="p-1.5 rounded text-neutral-400 hover:text-red-500 transition-colors"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </section>
      </div>
    </div>
  );
}
