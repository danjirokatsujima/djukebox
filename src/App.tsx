import { Moon, Sun, Upload } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { audioEngine } from './audio/AudioEngine';
import { ConfirmModal, type ConfirmModalRequest } from './components/ConfirmModal';
import { DjModeView } from './components/DjModeView';
import { PlayerView } from './components/PlayerView';
import { PlaylistView } from './components/PlaylistView';
import { OfflineIndicator, PWAInstallButton } from './components/PWAInstallPrompt';
import type {
  AppView,
  Playlist,
  RepeatMode,
  Track,
  VisualizerEffectId,
  VisualizerParams,
  VisualizerPreset,
} from './types/music';
import {
  analyzeAudioBufferPeaksAndBpm,
  cleanNonPlaceholder,
  extractLrcTags,
  fetchDynamicLyrics,
  fetchInternetCoverArt,
  generateFallbackPeaks,
  getFolderPath,
  indexFolderImages,
  parseAudioFileMetadata,
  parseLrcLyrics,
} from './utils/audioMetadata';
import { BUILT_IN_VISUALIZER_PRESETS, createDemoTracks } from './utils/demoAudio';
import {
  computeTrackFingerprint,
  findDuplicateLibraryTrack,
  mergeImportedPlaylistsBundle,
  reconcilePlaylistsWithLibrary,
  serializePlaylistsBundle,
  triggerPlaylistsDownload,
  type PlaylistImportSummary,
} from './utils/playlistSync';
import {
  deletePlaylistRecord,
  deleteTrackRecord,
  deleteVisualizerPresetRecord,
  loadAllPlaylists,
  loadAllTrackRecords,
  loadCustomVisualizerPresets,
  loadPersistedPlayerState,
  loadPersistedPlaylistsTabState,
  loadSavedTheme,
  loadSavedView,
  requestPersistentStorage,
  saveActiveView,
  savePersistedPlayerState,
  savePlaylistRecord,
  saveThemePreference,
  saveTrackRecord,
  saveVisualizerPresetRecord,
  updateTrackMetadataInDb,
  type DbWriteResult,
} from './utils/storage';
import {
  exportFullZipBackup,
  importFullZipBackup,
  type ZipImportSummary,
} from './utils/zipBackup';

const AUDIO_EXTENSIONS = /\.(mp3|wav|flac|ogg|m4a|aac|opus|webm|aiff)$/i;

type FileSystemEntryLike = {
  isFile: boolean;
  isDirectory: boolean;
  name: string;
  fullPath: string;
  file?: (cb: (f: File) => void, err?: () => void) => void;
  createReader?: () => {
    readEntries: (cb: (entries: FileSystemEntryLike[]) => void, err?: () => void) => void;
  };
};

async function collectDroppedFiles(dataTransfer: DataTransfer): Promise<File[]> {
  const items = dataTransfer.items ? Array.from(dataTransfer.items) : [];
  const entries = items
    .map((item) => {
      const fn = (item as unknown as { webkitGetAsEntry?: () => FileSystemEntryLike | null }).webkitGetAsEntry;
      return typeof fn === 'function' ? fn.call(item) : null;
    })
    .filter((entry): entry is FileSystemEntryLike => Boolean(entry));

  if (entries.length === 0) {
    return Array.from(dataTransfer.files || []);
  }

  const collected: File[] = [];

  const readEntry = async (entry: FileSystemEntryLike, parentPath: string): Promise<void> => {
    if (entry.isFile && entry.file) {
      await new Promise<void>((resolve) => {
        entry.file!(
          (file) => {
            const rel = parentPath ? `${parentPath}/${file.name}` : file.name;
            Object.defineProperty(file, '_relativePath', { value: rel, configurable: true });
            collected.push(file);
            resolve();
          },
          () => resolve(),
        );
      });
      return;
    }

    if (entry.isDirectory && entry.createReader) {
      const reader = entry.createReader();
      const nextParent = parentPath ? `${parentPath}/${entry.name}` : entry.name;
      const readBatch = (): Promise<FileSystemEntryLike[]> =>
        new Promise((resolve) => {
          reader.readEntries(
            (batch) => resolve(batch),
            () => resolve([]),
          );
        });

      while (true) {
        const batch = await readBatch();
        if (batch.length === 0) break;
        for (const child of batch) {
          await readEntry(child, nextParent);
        }
      }
    }
  };

  for (const entry of entries) {
    await readEntry(entry, '');
  }

  return collected.length > 0 ? collected : Array.from(dataTransfer.files || []);
}

export default function App() {
  const initialSavedPlayerRef = useRef(loadPersistedPlayerState());
  const savedPlayer = initialSavedPlayerRef.current;

  const [theme, setTheme] = useState<'light' | 'dark'>(() => loadSavedTheme());
  const [view, setView] = useState<AppView>(() => loadSavedView());
  const [hydrated, setHydrated] = useState(false);
  const [tracks, setTracks] = useState<Track[]>([]);
  const [playlists, setPlaylists] = useState<Playlist[]>([]);
  const [activeTrackId, setActiveTrackId] = useState<string | null>(
    () => (typeof savedPlayer.activeTrackId === 'string' ? savedPlayer.activeTrackId : null),
  );
  const [activePlaylistId, setActivePlaylistId] = useState<string | null>(
    () => (typeof savedPlayer.activePlaylistId === 'string' ? savedPlayer.activePlaylistId : null),
  );
  const [queueFilter, setQueueFilter] = useState<string>(() => {
    if (typeof savedPlayer.activePlaylistId === 'string' && savedPlayer.activePlaylistId) {
      return savedPlayer.activePlaylistId;
    }
    return typeof savedPlayer.queueFilter === 'string' && savedPlayer.queueFilter
      ? savedPlayer.queueFilter
      : 'all';
  });

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState<number>(() =>
    typeof savedPlayer.volume === 'number' && Number.isFinite(savedPlayer.volume)
      ? Math.max(0, Math.min(1, savedPlayer.volume))
      : 0.85,
  );
  const [shuffle, setShuffle] = useState<boolean>(() => Boolean(savedPlayer.shuffle));
  const [repeatMode, setRepeatMode] = useState<RepeatMode>(() =>
    savedPlayer.repeatMode === 'off' || savedPlayer.repeatMode === 'one' || savedPlayer.repeatMode === 'all'
      ? savedPlayer.repeatMode
      : 'all',
  );
  const [vizControlsOpen, setVizControlsOpen] = useState<boolean>(() =>
    Boolean(savedPlayer.vizControlsOpen),
  );
  const [hideSamples, setHideSamples] = useState<boolean>(() =>
    Boolean(loadPersistedPlaylistsTabState().hideSamples),
  );

  const [lyricsLoading, setLyricsLoading] = useState(false);
  const [coverLoadingId, setCoverLoadingId] = useState<string | null>(null);
  const [isDraggingFiles, setIsDraggingFiles] = useState(false);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [zipBusy, setZipBusy] = useState(false);
  const [confirmRequest, setConfirmRequest] = useState<ConfirmModalRequest | null>(null);

  // Visualizer state
  const [customPresets, setCustomPresets] = useState<VisualizerPreset[]>([]);
  const allPresets = useMemo(
    () => [...BUILT_IN_VISUALIZER_PRESETS, ...customPresets],
    [customPresets],
  );
  const [selectedPresetId, setSelectedPresetId] = useState<string>(() =>
    typeof savedPlayer.selectedPresetId === 'string' && savedPlayer.selectedPresetId
      ? savedPlayer.selectedPresetId
      : BUILT_IN_VISUALIZER_PRESETS[0].id,
  );
  const [activeEffect, setActiveEffect] = useState<VisualizerEffectId>(() =>
    savedPlayer.activeEffect || BUILT_IN_VISUALIZER_PRESETS[0].effect,
  );
  const [activeParams, setActiveParams] = useState<VisualizerParams>(() =>
    savedPlayer.activeParams
      ? { ...BUILT_IN_VISUALIZER_PRESETS[0].params, ...savedPlayer.activeParams }
      : BUILT_IN_VISUALIZER_PRESETS[0].params,
  );

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const coverLookupInFlightRef = useRef<
    Map<
      string,
      { track: Track; manual?: boolean; bypassCache?: boolean; preferLyricsMetadata?: boolean } | null
    >
  >(new Map());
  const coverLookupPromiseRef = useRef<Map<string, Promise<void>>>(new Map());
  const noticeTimerRef = useRef<number | null>(null);
  const tracksRef = useRef<Track[]>(tracks);
  tracksRef.current = tracks;
  const playlistsRef = useRef<Playlist[]>(playlists);
  playlistsRef.current = playlists;
  const customPresetsRef = useRef<VisualizerPreset[]>(customPresets);
  customPresetsRef.current = customPresets;

  const showNotice = useCallback((message: string | null, durationMs = 4200) => {
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
      noticeTimerRef.current = null;
    }
    setImportNotice(message);
    if (message && durationMs > 0) {
      noticeTimerRef.current = window.setTimeout(() => {
        setImportNotice(null);
        noticeTimerRef.current = null;
      }, durationMs);
    }
  }, []);

  const reportDbWriteFailure = useCallback(
    (res: DbWriteResult) => {
      if (res.ok || res.notFound) return;
      showNotice(
        res.quotaExceeded
          ? 'Browser storage is full — changes were applied for this session only. Export a ZIP backup or free space.'
          : 'Could not save metadata changes to browser storage.',
        6000,
      );
    },
    [showNotice],
  );

  const playerTracks = useMemo(
    () => (hideSamples ? tracks.filter((t) => !t.isDemo) : tracks),
    [tracks, hideSamples],
  );

  const activeTrack = useMemo(
    () => playerTracks.find((t) => t.id === activeTrackId) || null,
    [playerTracks, activeTrackId],
  );

  // Sync theme to <html class="dark">
  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    saveThemePreference(theme);
  }, [theme]);

  // Persist active tab
  useEffect(() => {
    saveActiveView(view);
  }, [view]);

  // Persist Player & Visualizer state
  useEffect(() => {
    if (!hydrated) return;
    savePersistedPlayerState({
      activeTrackId,
      activePlaylistId,
      queueFilter,
      shuffle,
      repeatMode,
      volume,
      vizControlsOpen,
      selectedPresetId,
      activeEffect,
      activeParams,
    });
  }, [
    hydrated,
    activeTrackId,
    activePlaylistId,
    queueFilter,
    shuffle,
    repeatMode,
    volume,
    vizControlsOpen,
    selectedPresetId,
    activeEffect,
    activeParams,
  ]);

  // Initial load: demo tracks + saved IndexedDB tracks, playlists, and presets
  useEffect(() => {
    let cancelled = false;

    async function hydrate() {
      const demos = createDemoTracks();
      const [savedRecords, savedPlaylists, savedPresets] = await Promise.all([
        loadAllTrackRecords(),
        loadAllPlaylists(),
        loadCustomVisualizerPresets(),
      ]);

      if (cancelled) return;
      if (savedRecords.length > 0) {
        void requestPersistentStorage();
      }

      const restoredTracks: Track[] = [];
      for (const rec of savedRecords) {
        if (!rec.audioBlob) continue;
        const audioUrl = URL.createObjectURL(rec.audioBlob);
        const persistedUrl =
          rec.coverUrl && !rec.coverUrl.startsWith('blob:') ? rec.coverUrl : null;
        const coverUrl = rec.coverBlob ? URL.createObjectURL(rec.coverBlob) : persistedUrl;
        const coverSource = !coverUrl && rec.coverSource === 'internet' ? 'none' : rec.coverSource;
        const fileSize = rec.fileSize || rec.audioBlob.size;
        const fingerprint =
          rec.fingerprint ||
          computeTrackFingerprint({
            id: rec.id,
            fileName: rec.fileName,
            fileSize,
            title: rec.title,
            artist: rec.artist,
            duration: rec.duration,
            isDemo: rec.isDemo,
          });
        restoredTracks.push({
          id: rec.id,
          title: rec.title,
          artist: rec.artist,
          album: rec.album,
          duration: rec.duration,
          bpm: rec.bpm,
          fileName: rec.fileName,
          fileSize,
          fingerprint,
          folderPath: rec.folderPath,
          audioUrl,
          coverUrl,
          coverSource,
          lyrics: rec.lyrics,
          waveformPeaks: rec.waveformPeaks.length > 0 ? rec.waveformPeaks : generateFallbackPeaks(),
          isDemo: rec.isDemo,
          addedAt: rec.addedAt,
        });
      }

      const combined = [...restoredTracks, ...demos];
      const reconciled = reconcilePlaylistsWithLibrary(savedPlaylists, combined);
      if (reconciled.changedPlaylists.length > 0) {
        for (const changedPl of reconciled.changedPlaylists) {
          void savePlaylistRecord(changedPl);
        }
      }

      setTracks(combined);
      setPlaylists(reconciled.nextPlaylists);
      setCustomPresets(savedPresets);

      const saved = initialSavedPlayerRef.current;
      const validPlaylist =
        typeof saved.activePlaylistId === 'string' &&
        reconciled.nextPlaylists.some((p) => p.id === saved.activePlaylistId)
          ? saved.activePlaylistId
          : null;
      setActivePlaylistId(validPlaylist);

      if (validPlaylist) {
        setQueueFilter(validPlaylist);
      } else if (
        typeof saved.queueFilter === 'string' &&
        saved.queueFilter !== 'all' &&
        reconciled.nextPlaylists.some((p) => p.id === saved.queueFilter)
      ) {
        setQueueFilter(saved.queueFilter);
      } else {
        setQueueFilter('all');
      }

      const initialHideSamples = Boolean(loadPersistedPlaylistsTabState().hideSamples);
      const initialPool = initialHideSamples ? combined.filter((t) => !t.isDemo) : combined;
      const savedTrack =
        typeof saved.activeTrackId === 'string'
          ? initialPool.find((t) => t.id === saved.activeTrackId)
          : undefined;
      const initialTrack = savedTrack || initialPool[0] || null;
      if (initialTrack) {
        setActiveTrackId(initialTrack.id);
        setDuration(initialTrack.duration);
      } else {
        setActiveTrackId(null);
        setDuration(0);
      }

      const mergedPresets = [...BUILT_IN_VISUALIZER_PRESETS, ...savedPresets];
      if (
        typeof saved.selectedPresetId === 'string' &&
        !mergedPresets.some((p) => p.id === saved.selectedPresetId)
      ) {
        setSelectedPresetId(BUILT_IN_VISUALIZER_PRESETS[0].id);
      }

      audioEngine.setMasterVolume(
        typeof saved.volume === 'number' && Number.isFinite(saved.volume) ? saved.volume : 0.85,
      );
      setHydrated(true);
    }

    void hydrate();
    return () => {
      cancelled = true;
    };
  }, []);

  // Automatic cover art lookup helper (internet tier, informed by resolved lyrics when available)
  const lookupInternetCoverForTrack = useCallback(
    async (
      track: Track,
      options?: {
        manual?: boolean;
        bypassCache?: boolean;
        preferLyricsMetadata?: boolean;
      },
    ): Promise<void> => {
      if (coverLookupInFlightRef.current.has(track.id)) {
        if (options?.manual || track.lyrics?.found) {
          coverLookupInFlightRef.current.set(track.id, {
            track,
            manual: options?.manual,
            bypassCache: options?.bypassCache,
            preferLyricsMetadata: options?.preferLyricsMetadata,
          });
        }
        return coverLookupPromiseRef.current.get(track.id) ?? Promise.resolve();
      }

      coverLookupInFlightRef.current.set(track.id, null);
      setCoverLoadingId(track.id);

      const runPromise = (async () => {
        let queuedRetry: {
          track: Track;
          manual?: boolean;
          bypassCache?: boolean;
          preferLyricsMetadata?: boolean;
        } | null = null;
        let foundResult = false;
        try {
          const res = await fetchInternetCoverArt(
            track.artist,
            track.title,
            track.album,
            track.lyrics,
            {
              bypassCache: options?.bypassCache,
              preferLyricsMetadata: options?.preferLyricsMetadata,
            },
          );
          if (res) {
            foundResult = true;
            const latestTrack = tracksRef.current.find((t) => t.id === track.id) || track;
            const prevCover = latestTrack.coverUrl;
            const lyricsArtist = cleanNonPlaceholder(latestTrack.lyrics?.resolvedArtist);
            const lyricsAlbum = cleanNonPlaceholder(latestTrack.lyrics?.resolvedAlbum);
            const coverArtist = cleanNonPlaceholder(res.resolvedArtist);
            const coverAlbum = cleanNonPlaceholder(res.resolvedAlbum);

            const preferredLyricsArtist =
              lyricsArtist &&
              coverArtist &&
              coverArtist.toLowerCase() === lyricsArtist.toLowerCase()
                ? coverArtist
                : lyricsArtist;

            let nextArtist = latestTrack.artist;
            if (options?.preferLyricsMetadata && (preferredLyricsArtist || coverArtist)) {
              nextArtist = preferredLyricsArtist || coverArtist;
            } else if (latestTrack.artist === 'Unknown Artist' && (coverArtist || preferredLyricsArtist)) {
              nextArtist = coverArtist || preferredLyricsArtist;
            } else if (options?.manual && latestTrack.lyrics?.found && preferredLyricsArtist) {
              nextArtist = preferredLyricsArtist;
            } else if (
              coverArtist &&
              coverArtist.toLowerCase() === latestTrack.artist.toLowerCase() &&
              coverArtist !== latestTrack.artist
            ) {
              nextArtist = coverArtist;
            }

            const artistChanged = nextArtist.toLowerCase() !== latestTrack.artist.toLowerCase();
            let nextAlbum = latestTrack.album;
            if (artistChanged) {
              nextAlbum = coverAlbum || lyricsAlbum || '';
            } else if ((options?.preferLyricsMetadata || options?.manual) && (coverAlbum || lyricsAlbum)) {
              nextAlbum = coverAlbum || lyricsAlbum;
            } else if (!latestTrack.album && (coverAlbum || lyricsAlbum)) {
              nextAlbum = coverAlbum || lyricsAlbum;
            }

            setTracks((prev) =>
              prev.map((t) =>
                t.id === track.id
                  ? {
                      ...t,
                      coverUrl: res.coverUrl,
                      coverSource: res.source,
                      artist: nextArtist,
                      album: nextAlbum,
                    }
                  : t,
              ),
            );
            if (prevCover && prevCover !== res.coverUrl && prevCover.startsWith('blob:')) {
              URL.revokeObjectURL(prevCover);
            }

            const dbPatch: {
              coverBlob?: Blob;
              coverUrl: string | null;
              coverSource: Track['coverSource'];
              artist?: string;
              album?: string;
            } = {
              coverBlob: res.coverBlob || undefined,
              coverUrl: res.coverBlob ? null : res.proxyUrl,
              coverSource: res.source,
            };
            if (nextArtist !== latestTrack.artist) dbPatch.artist = nextArtist;
            if (nextAlbum !== latestTrack.album) dbPatch.album = nextAlbum;
            const dbRes = await updateTrackMetadataInDb(track.id, dbPatch);
            if (!dbRes.ok && !dbRes.notFound) {
              reportDbWriteFailure(dbRes);
            } else if (options?.manual) {
              showNotice('Updated cover art from online search', 3200);
            }
          } else {
            const latestTrack = tracksRef.current.find((t) => t.id === track.id) || track;
            if (options?.manual && latestTrack.lyrics?.found) {
              const lyricsArtist = cleanNonPlaceholder(latestTrack.lyrics.resolvedArtist);
              const lyricsAlbum = cleanNonPlaceholder(latestTrack.lyrics.resolvedAlbum);
              if (lyricsArtist && lyricsArtist.toLowerCase() !== latestTrack.artist.toLowerCase()) {
                const nextAlbum = lyricsAlbum || '';
                setTracks((prev) =>
                  prev.map((t) =>
                    t.id === track.id ? { ...t, artist: lyricsArtist, album: nextAlbum } : t,
                  ),
                );
                const dbRes = await updateTrackMetadataInDb(track.id, {
                  artist: lyricsArtist,
                  album: nextAlbum,
                });
                reportDbWriteFailure(dbRes);
              }
            }
            if (options?.manual) {
              const hasAnyQuery = Boolean(
                (latestTrack.artist && latestTrack.artist !== 'Unknown Artist') ||
                  latestTrack.title ||
                  latestTrack.album ||
                  latestTrack.lyrics?.resolvedArtist ||
                  latestTrack.lyrics?.resolvedTitle,
              );
              showNotice(
                hasAnyQuery
                  ? 'No matching cover art found online for this track'
                  : 'Refine artist or track title in Lyrics search to look up cover art',
                4000,
              );
            }
          }
        } finally {
          queuedRetry = coverLookupInFlightRef.current.get(track.id) || null;
          coverLookupInFlightRef.current.delete(track.id);
          coverLookupPromiseRef.current.delete(track.id);
          setCoverLoadingId((prev) => (prev === track.id ? null : prev));
        }

        if (queuedRetry && (!foundResult || queuedRetry.manual)) {
          const latest =
            tracksRef.current.find((t) => t.id === queuedRetry.track.id) || queuedRetry.track;
          if (
            queuedRetry.manual ||
            (latest.coverSource !== 'embedded' && latest.coverSource !== 'folder')
          ) {
            await lookupInternetCoverForTrack(latest, {
              manual: queuedRetry.manual,
              bypassCache: queuedRetry.bypassCache,
              preferLyricsMetadata: queuedRetry.preferLyricsMetadata,
            });
          }
        }
      })();

      coverLookupPromiseRef.current.set(track.id, runPromise);
      return runPromise;
    },
    [reportDbWriteFailure, showNotice],
  );

  // Lyrics lookup helper (also teaches cover art module & track metadata from resolved lyrics)
  const lookupLyricsForTrack = useCallback(
    async (
      trackId: string,
      artist: string,
      title: string,
      album: string,
      dur: number,
      fromManualSearch = false,
    ) => {
      setLyricsLoading(true);
      const result = await fetchDynamicLyrics(artist, title, album, dur);
      setLyricsLoading(false);

      const currentTrack = tracksRef.current.find((t) => t.id === trackId);
      const manualArtist = fromManualSearch ? cleanNonPlaceholder(artist) : '';
      const candidateArtist = result.found
        ? cleanNonPlaceholder(result.resolvedArtist) || manualArtist
        : manualArtist;
      const shouldUpdateArtist = Boolean(
        currentTrack &&
          candidateArtist &&
          (fromManualSearch || currentTrack.artist === 'Unknown Artist'),
      );
      const nextArtist =
        shouldUpdateArtist && currentTrack ? candidateArtist : currentTrack?.artist;

      const artistChanged = Boolean(
        currentTrack &&
          nextArtist &&
          nextArtist.toLowerCase() !== currentTrack.artist.toLowerCase(),
      );
      const candidateAlbum = result.found ? cleanNonPlaceholder(result.resolvedAlbum) : '';
      let nextAlbum = currentTrack?.album;
      if (currentTrack) {
        if (result.found) {
          if (candidateAlbum && (!currentTrack.album || fromManualSearch || artistChanged)) {
            nextAlbum = candidateAlbum;
          } else if (artistChanged) {
            nextAlbum = '';
          }
        } else if (artistChanged) {
          nextAlbum = '';
        }
      }

      setTracks((prev) =>
        prev.map((t) => {
          if (t.id !== trackId) return t;
          return {
            ...t,
            artist: nextArtist ?? t.artist,
            album: nextAlbum ?? t.album,
            lyrics: result,
          };
        }),
      );

      const dbPatch: { lyrics: typeof result; artist?: string; album?: string } = { lyrics: result };
      if (nextArtist !== undefined && currentTrack && nextArtist !== currentTrack.artist) {
        dbPatch.artist = nextArtist;
      }
      if (nextAlbum !== undefined && currentTrack && nextAlbum !== currentTrack.album) {
        dbPatch.album = nextAlbum;
      }
      const dbRes = await updateTrackMetadataInDb(trackId, dbPatch);
      reportDbWriteFailure(dbRes);

      if (
        currentTrack &&
        currentTrack.coverSource !== 'embedded' &&
        currentTrack.coverSource !== 'folder' &&
        (result.found || (fromManualSearch && artistChanged))
      ) {
        const revealedArtist = Boolean(
          currentTrack.artist === 'Unknown Artist' && result.resolvedArtist,
        );
        const revealedAlbum = Boolean(!currentTrack.album && result.resolvedAlbum);
        const missingCover = !currentTrack.coverUrl || currentTrack.coverSource === 'none';

        if (missingCover || revealedArtist || revealedAlbum || artistChanged || fromManualSearch) {
          const enrichedTrack: Track = {
            ...currentTrack,
            artist: nextArtist || currentTrack.artist,
            album: nextAlbum ?? currentTrack.album,
            lyrics: result,
          };
          void lookupInternetCoverForTrack(enrichedTrack, {
            bypassCache: fromManualSearch,
            preferLyricsMetadata:
              result.found &&
              (fromManualSearch || revealedArtist || revealedAlbum || artistChanged),
          });
        }
      }
    },
    [lookupInternetCoverForTrack, reportDbWriteFailure],
  );

  // Load selected track into Player <audio> element
  useEffect(() => {
    const audio = audioEngine.getPlayerAudio();
    if (!activeTrack) return;

    if (audio && audio.src !== activeTrack.audioUrl) {
      audio.src = activeTrack.audioUrl;
      audio.load();
      setCurrentTime(0);
      setDuration(activeTrack.duration || 0);
      if (isPlaying) {
        void audio.play().catch(() => setIsPlaying(false));
      }
    }

    if (activeTrack.isDemo) return;

    let cancelled = false;
    const needsLyrics = !activeTrack.lyrics;
    const needsCover = !activeTrack.coverUrl && activeTrack.coverSource === 'none';

    // When artist is still unknown and cover art is missing, resolve cover art first so
    // iTunes/MusicBrainz can identify the real artist & album before lyrics search runs.
    if (activeTrack.artist === 'Unknown Artist' && needsCover && needsLyrics) {
      void (async () => {
        await lookupInternetCoverForTrack(activeTrack);
        if (cancelled) return;
        const latest = tracksRef.current.find((t) => t.id === activeTrack.id) || activeTrack;
        if (!latest.lyrics) {
          void lookupLyricsForTrack(
            latest.id,
            latest.artist,
            latest.title,
            latest.album,
            latest.duration,
          );
        }
      })();
      return () => {
        cancelled = true;
      };
    }

    // Automatically fetch lyrics if not yet fetched
    if (needsLyrics) {
      void lookupLyricsForTrack(
        activeTrack.id,
        activeTrack.artist,
        activeTrack.title,
        activeTrack.album,
        activeTrack.duration,
      );
    }

    // Automatically fetch internet cover art if missing (e.g. restored track or initial failure)
    if (needsCover) {
      void lookupInternetCoverForTrack(activeTrack);
    }

    return () => {
      cancelled = true;
    };
  }, [activeTrack?.id]);

  // Ensure hidden sample tracks are never active or playing on the Player tab
  useEffect(() => {
    if (!hydrated) return;
    if (hideSamples) {
      const currentInFull = tracks.find((t) => t.id === activeTrackId);
      if (currentInFull?.isDemo) {
        const audio = audioEngine.getPlayerAudio();
        if (audio) {
          audio.pause();
          audio.removeAttribute('src');
          audio.load();
        }
        setIsPlaying(false);
        setCurrentTime(0);
        const replacement = playerTracks[0] || null;
        setActiveTrackId(replacement ? replacement.id : null);
        setDuration(replacement ? replacement.duration : 0);
      }
    } else if (!activeTrackId && tracks.length > 0) {
      setActiveTrackId(tracks[0].id);
      setDuration(tracks[0].duration);
    }
  }, [hydrated, hideSamples, activeTrackId, tracks, playerTracks]);

  // Next / Previous track navigation (excludes hidden sample tracks)
  const getQueueTrackIds = useCallback((): string[] => {
    const allowedIds = new Set(playerTracks.map((t) => t.id));
    if (activePlaylistId) {
      const pl = playlists.find((p) => p.id === activePlaylistId);
      if (pl) {
        const filtered = pl.trackIds.filter((id) => allowedIds.has(id));
        if (filtered.length > 0) return filtered;
      }
    }
    return playerTracks.map((t) => t.id);
  }, [activePlaylistId, playlists, playerTracks]);

  const handleNextTrack = useCallback(() => {
    const ids = getQueueTrackIds();
    if (ids.length === 0) return;

    const audio = audioEngine.getPlayerAudio();
    if (repeatMode === 'one' && audio) {
      audio.currentTime = 0;
      void audio.play();
      return;
    }

    if (shuffle && ids.length > 1) {
      const candidates = ids.filter((id) => id !== activeTrackId);
      const nextId = candidates[Math.floor(Math.random() * candidates.length)];
      setActiveTrackId(nextId);
      setIsPlaying(true);
      return;
    }

    const idx = activeTrackId ? ids.indexOf(activeTrackId) : -1;
    if (idx === -1 || idx === ids.length - 1) {
      if (repeatMode === 'all') {
        setActiveTrackId(ids[0]);
        setIsPlaying(true);
      } else {
        setIsPlaying(false);
      }
    } else {
      setActiveTrackId(ids[idx + 1]);
      setIsPlaying(true);
    }
  }, [getQueueTrackIds, repeatMode, shuffle, activeTrackId]);

  const handlePrevTrack = useCallback(() => {
    const audio = audioEngine.getPlayerAudio();
    if (audio && audio.currentTime > 3) {
      audio.currentTime = 0;
      return;
    }
    const ids = getQueueTrackIds();
    if (ids.length === 0) return;
    const idx = activeTrackId ? ids.indexOf(activeTrackId) : 0;
    const prevIdx = (idx - 1 + ids.length) % ids.length;
    setActiveTrackId(ids[prevIdx]);
    setIsPlaying(true);
  }, [getQueueTrackIds, activeTrackId]);

  // Attach Player <audio> listeners
  useEffect(() => {
    audioEngine.ensureInitialized();
    const audio = audioEngine.getPlayerAudio();
    if (!audio) return;

    const onTimeUpdate = () => setCurrentTime(audio.currentTime || 0);
    const onLoadedMeta = () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        setDuration(audio.duration);
      }
    };
    const onPlay = () => setIsPlaying(true);
    const onPause = () => setIsPlaying(false);
    const onEnded = () => handleNextTrack();

    audio.addEventListener('timeupdate', onTimeUpdate);
    audio.addEventListener('loadedmetadata', onLoadedMeta);
    audio.addEventListener('play', onPlay);
    audio.addEventListener('pause', onPause);
    audio.addEventListener('ended', onEnded);

    return () => {
      audio.removeEventListener('timeupdate', onTimeUpdate);
      audio.removeEventListener('loadedmetadata', onLoadedMeta);
      audio.removeEventListener('play', onPlay);
      audio.removeEventListener('pause', onPause);
      audio.removeEventListener('ended', onEnded);
    };
  }, [handleNextTrack]);

  // Import local files & folders (in-file -> in-folder -> on-internet cover art waterfall + dupe guardrails)
  const importLocalFiles = useCallback(
    async (fileList: FileList | File[]) => {
      const files = Array.from(fileList);
      const audioFiles = files.filter(
        (f) => f.type.startsWith('audio/') || AUDIO_EXTENSIONS.test(f.name),
      );
      if (audioFiles.length === 0) return;

      showNotice(
        `Importing ${audioFiles.length} audio file${audioFiles.length > 1 ? 's' : ''}...`,
        0,
      );
      void requestPersistentStorage();
      const folderImagesMap = indexFolderImages(files);
      const ctx = audioEngine.ensureInitialized();

      const addedTracks: Track[] = [];
      let skippedDuplicates = 0;
      let quotaExceededCount = 0;

      for (const file of audioFiles) {
        const folderPath = getFolderPath(file);
        const meta = await parseAudioFileMetadata(file, folderImagesMap);

        const existingDupe = findDuplicateLibraryTrack(
          file,
          {
            title: meta.title,
            artist: meta.artist,
            duration: meta.duration,
            folderPath,
          },
          [...tracksRef.current, ...addedTracks],
        );
        if (existingDupe) {
          skippedDuplicates += 1;
          continue;
        }

        const audioInfo = await analyzeAudioBufferPeaksAndBpm(file, ctx);

        const finalDuration = meta.duration > 0 ? meta.duration : audioInfo.duration;
        const finalBpm = meta.bpm > 0 ? meta.bpm : audioInfo.bpm;
        const id = `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

        const parsedLyrics = meta.embeddedLyrics
          ? (() => {
              const lrcTags = extractLrcTags(meta.embeddedLyrics);
              const synced = parseLrcLyrics(meta.embeddedLyrics);
              return {
                found: true,
                synced,
                plain: synced.length > 0 ? synced.map((l) => l.text).join('\n') : meta.embeddedLyrics,
                source: 'Embedded Tag',
                instrumental: false,
                offsetSeconds: 0,
                resolvedArtist: lrcTags.artist || null,
                resolvedTitle: lrcTags.title || null,
                resolvedAlbum: lrcTags.album || null,
              };
            })()
          : null;

        const resolvedTitle = meta.title;
        const resolvedArtist =
          meta.artist === 'Unknown Artist' && parsedLyrics?.resolvedArtist
            ? parsedLyrics.resolvedArtist
            : meta.artist;
        const fingerprint = computeTrackFingerprint({
          id,
          fileName: file.name,
          fileSize: file.size,
          title: resolvedTitle,
          artist: resolvedArtist,
          duration: finalDuration,
          isDemo: false,
        });

        const track: Track = {
          id,
          title: resolvedTitle,
          artist: resolvedArtist,
          album: meta.album || parsedLyrics?.resolvedAlbum || '',
          duration: finalDuration,
          bpm: finalBpm,
          fileName: file.name,
          fileSize: file.size,
          fingerprint,
          folderPath,
          audioUrl: URL.createObjectURL(file),
          coverUrl: meta.coverUrl,
          coverSource: meta.coverSource,
          lyrics: parsedLyrics,
          waveformPeaks: audioInfo.peaks,
          isDemo: false,
          addedAt: Date.now(),
        };

        addedTracks.push(track);

        // Save to IndexedDB before follow-up cover/lyrics lookups touch this record
        const saveRes = await saveTrackRecord({
          id: track.id,
          title: track.title,
          artist: track.artist,
          album: track.album,
          duration: track.duration,
          bpm: track.bpm,
          fileName: track.fileName,
          fileSize: track.fileSize,
          fingerprint: track.fingerprint,
          folderPath: track.folderPath,
          audioBlob: file,
          coverBlob: meta.coverBlob || undefined,
          coverSource: track.coverSource,
          lyrics: track.lyrics,
          waveformPeaks: track.waveformPeaks,
          addedAt: track.addedAt,
        });
        if (!saveRes.ok) {
          quotaExceededCount += 1;
        }
      }

      const nextLibrary = [...addedTracks, ...tracksRef.current];
      if (addedTracks.length > 0) {
        setTracks(nextLibrary);

        if (addedTracks[0]) {
          setActiveTrackId(addedTracks[0].id);
          const audio = audioEngine.getPlayerAudio();
          if (audio) {
            audio.src = addedTracks[0].audioUrl;
            audio.load();
            void audio.play().catch(() => {});
          }
        }
      }

      // Auto-link any pending tracks from imported playlists
      const reconciled = reconcilePlaylistsWithLibrary(playlistsRef.current, nextLibrary);
      if (reconciled.changedPlaylists.length > 0) {
        setPlaylists(reconciled.nextPlaylists);
        for (const changedPl of reconciled.changedPlaylists) {
          void savePlaylistRecord(changedPl);
        }
      }

      const noticeParts: string[] = [];
      if (addedTracks.length > 0) {
        noticeParts.push(
          `Added ${addedTracks.length} track${addedTracks.length === 1 ? '' : 's'}`,
        );
      }
      if (skippedDuplicates > 0) {
        noticeParts.push(
          `${skippedDuplicates} duplicate${skippedDuplicates === 1 ? '' : 's'} skipped`,
        );
      }
      if (reconciled.linkedCount > 0) {
        noticeParts.push(
          `${reconciled.linkedCount} pending playlist track${reconciled.linkedCount === 1 ? '' : 's'} linked`,
        );
      }
      if (quotaExceededCount > 0) {
        noticeParts.push(
          `${quotaExceededCount} could not be saved (browser storage full)`,
        );
      }
      showNotice(
        noticeParts.length > 0 ? noticeParts.join(' · ') : null,
        quotaExceededCount > 0 ? 6500 : 4500,
      );

      // Step 3 of Cover Art Waterfall: throttled internet search (max 2 concurrent) for tracks lacking embedded/folder cover art
      const missingCoverTracks = addedTracks.filter((tr) => !tr.coverUrl);
      if (missingCoverTracks.length > 0) {
        void (async () => {
          let cursor = 0;
          const workerCount = Math.min(2, missingCoverTracks.length);
          const runWorker = async () => {
            while (cursor < missingCoverTracks.length) {
              const nextTrack = missingCoverTracks[cursor++];
              if (!nextTrack) break;
              await lookupInternetCoverForTrack(nextTrack);
              if (cursor < missingCoverTracks.length) {
                await new Promise((r) => setTimeout(r, 120));
              }
            }
          };
          await Promise.all(Array.from({ length: workerCount }, () => runWorker()));
        })();
      }
    },
    [lookupInternetCoverForTrack, showNotice],
  );

  // Player controls
  const handleSelectTrack = (trackId: string, playlistId: string | null = null) => {
    audioEngine.ensureInitialized();
    const tr = playerTracks.find((t) => t.id === trackId);
    if (!tr) return;
    setActivePlaylistId(playlistId);
    setQueueFilter(playlistId || 'all');
    setActiveTrackId(trackId);
    const audio = audioEngine.getPlayerAudio();
    if (audio) {
      audio.src = tr.audioUrl;
      audio.load();
      void audio.play().catch(() => {});
    }
  };

  const handleTogglePlay = () => {
    if (!activeTrack) return;
    const ctx = audioEngine.ensureInitialized();
    if (ctx.state === 'suspended') void ctx.resume();
    const audio = audioEngine.getPlayerAudio();
    if (!audio) return;
    if (!audio.src) {
      audio.src = activeTrack.audioUrl;
      audio.load();
    }
    if (audio.paused) {
      void audio.play().catch(() => {});
    } else {
      audio.pause();
    }
  };

  const handleSeek = (timeSec: number) => {
    const audio = audioEngine.getPlayerAudio();
    if (!audio) return;
    audio.currentTime = Math.max(0, Math.min(duration || 0, timeSec));
    setCurrentTime(audio.currentTime);
  };

  const handleVolumeChange = (vol: number) => {
    setVolume(vol);
    audioEngine.setMasterVolume(vol);
  };

  // Playlist CRUD (with duplicate guardrails)
  const handleCreatePlaylist = (name: string): string => {
    const trimmed = name.trim();
    const existing = playlistsRef.current.find(
      (p) => p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (existing) {
      showNotice(`Playlist "${existing.name}" already exists`);
      return existing.id;
    }

    const id = `pl-${Date.now()}`;
    const pl: Playlist = {
      id,
      name: trimmed,
      trackIds: [],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };
    setPlaylists((prev) => [pl, ...prev]);
    void savePlaylistRecord(pl);
    return id;
  };

  const handleRenamePlaylist = (id: string, name: string) => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const conflict = playlistsRef.current.find(
      (p) => p.id !== id && p.name.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    if (conflict) {
      showNotice(`Playlist "${conflict.name}" already exists`);
      return;
    }

    setPlaylists((prev) =>
      prev.map((p) => {
        if (p.id !== id) return p;
        const updated = { ...p, name: trimmed, updatedAt: Date.now() };
        void savePlaylistRecord(updated);
        return updated;
      }),
    );
  };

  const handleDeletePlaylist = (id: string) => {
    const target = playlistsRef.current.find((p) => p.id === id);
    if (!target) return;
    setConfirmRequest({
      title: `Delete playlist "${target.name}"?`,
      message: `This removes the playlist (${target.trackIds.length} track${
        target.trackIds.length === 1 ? '' : 's'
      }).`,
      detail: 'Your local audio files will remain safe in All Local Tracks.',
      confirmLabel: 'Delete Playlist',
      tone: 'danger',
      onConfirm: () => {
        setPlaylists((prev) => prev.filter((p) => p.id !== id));
        if (activePlaylistId === id) {
          setActivePlaylistId(null);
        }
        if (queueFilter === id) {
          setQueueFilter('all');
        }
        void deletePlaylistRecord(id);
        showNotice(`Deleted playlist "${target.name}"`, 3000);
      },
    });
  };

  const handleAddTrackToPlaylist = (playlistId: string, trackId: string) => {
    const targetPlaylist = playlistsRef.current.find((p) => p.id === playlistId);
    if (!targetPlaylist) return;

    const incomingTrack = tracksRef.current.find((t) => t.id === trackId);
    const alreadyPresent = targetPlaylist.trackIds.some((existingId) => {
      if (existingId === trackId) return true;
      if (!incomingTrack?.fingerprint) return false;
      const existingTrack = tracksRef.current.find((t) => t.id === existingId);
      return Boolean(existingTrack?.fingerprint && existingTrack.fingerprint === incomingTrack.fingerprint);
    });

    if (alreadyPresent) {
      showNotice(`Already in "${targetPlaylist.name}"`, 2800);
      return;
    }

    setPlaylists((prev) =>
      prev.map((p) => {
        if (p.id !== playlistId) return p;
        if (p.trackIds.includes(trackId)) return p;
        const updated = {
          ...p,
          trackIds: [...p.trackIds, trackId],
          updatedAt: Date.now(),
        };
        void savePlaylistRecord(updated);
        return updated;
      }),
    );
  };

  const handleExportPlaylists = useCallback(() => {
    if (playlistsRef.current.length === 0) {
      showNotice('Create at least one playlist before exporting');
      return;
    }
    const bundle = serializePlaylistsBundle(playlistsRef.current, tracksRef.current);
    const fileName = triggerPlaylistsDownload(bundle);
    showNotice(
      `Exported ${bundle.playlists.length} playlist${bundle.playlists.length === 1 ? '' : 's'} (${fileName})`,
    );
  }, [showNotice]);

  const handleImportPlaylists = useCallback(
    async (
      file: File,
    ): Promise<{ ok: true; summary: PlaylistImportSummary } | { ok: false; error: string }> => {
      try {
        const text = await file.text();
        const parsed = JSON.parse(text) as unknown;
        const { nextPlaylists, changedPlaylists, summary } = mergeImportedPlaylistsBundle(
          parsed,
          playlistsRef.current,
          tracksRef.current,
        );

        if (changedPlaylists.length > 0) {
          setPlaylists(nextPlaylists);
          for (const pl of changedPlaylists) {
            void savePlaylistRecord(pl);
          }
        }

        const parts: string[] = [];
        if (summary.createdPlaylists > 0) parts.push(`${summary.createdPlaylists} new`);
        if (summary.mergedPlaylists > 0) parts.push(`${summary.mergedPlaylists} updated`);
        if (summary.unchangedPlaylists > 0) parts.push(`${summary.unchangedPlaylists} unchanged`);
        if (summary.tracksLinked > 0) parts.push(`${summary.tracksLinked} linked`);
        if (summary.duplicatesSkipped > 0) parts.push(`${summary.duplicatesSkipped} dupes skipped`);
        if (summary.pendingTracksCount > 0) {
          parts.push(`${summary.pendingTracksCount} awaiting local files`);
        }

        showNotice(
          parts.length > 0 ? `Playlist sync: ${parts.join(' · ')}` : 'Playlists already up to date',
          5500,
        );
        return { ok: true, summary };
      } catch (err) {
        const msg =
          err instanceof Error && err.message
            ? err.message
            : 'Could not read playlist JSON file.';
        showNotice(msg, 5000);
        return { ok: false, error: msg };
      }
    },
    [showNotice],
  );

  const handleExportZipBackup = useCallback(async () => {
    const localCount = tracksRef.current.filter((t) => !t.isDemo).length;
    if (
      localCount === 0 &&
      playlistsRef.current.length === 0 &&
      customPresetsRef.current.length === 0
    ) {
      showNotice('Add local tracks, playlists, or custom presets before creating a ZIP backup');
      return;
    }
    if (zipBusy) return;
    setZipBusy(true);
    try {
      const res = await exportFullZipBackup({
        tracks: tracksRef.current,
        playlists: playlistsRef.current,
        customPresets: customPresetsRef.current,
        onProgress: (msg) => showNotice(msg, 0),
      });
      const sizeMb = (res.totalBytes / (1024 * 1024)).toFixed(1);
      showNotice(
        `Backup ready: ${res.trackCount} track${res.trackCount === 1 ? '' : 's'}, ${
          res.playlistCount
        } playlist${res.playlistCount === 1 ? '' : 's'} (${sizeMb} MB)`,
        5500,
      );
    } catch (err) {
      const msg =
        err instanceof Error && err.message ? err.message : 'Failed to create ZIP backup.';
      showNotice(msg, 5000);
    } finally {
      setZipBusy(false);
    }
  }, [showNotice, zipBusy]);

  const handleImportZipBackup = useCallback(
    async (
      file: File,
    ): Promise<{ ok: true; summary: ZipImportSummary } | { ok: false; error: string }> => {
      if (zipBusy) {
        return { ok: false, error: 'A backup operation is already in progress.' };
      }
      setZipBusy(true);
      void requestPersistentStorage();
      try {
        const result = await importFullZipBackup({
          file,
          existingTracks: tracksRef.current,
          existingPlaylists: playlistsRef.current,
          existingPresets: [...BUILT_IN_VISUALIZER_PRESETS, ...customPresetsRef.current],
          onProgress: (msg) => showNotice(msg, 0),
        });

        if (result.addedTracks.length > 0) {
          setTracks((prev) => [...result.addedTracks, ...prev]);
        }
        if (result.addedPresets.length > 0) {
          setCustomPresets((prev) => [...prev, ...result.addedPresets]);
        }
        if (result.changedPlaylists.length > 0) {
          setPlaylists(result.nextPlaylists);
        }

        const { summary } = result;
        const parts: string[] = [];
        if (summary.tracksRestored > 0) parts.push(`${summary.tracksRestored} tracks restored`);
        if (summary.tracksSkippedDupes > 0) {
          parts.push(`${summary.tracksSkippedDupes} duplicate tracks skipped`);
        }
        if (summary.playlistSummary.createdPlaylists > 0) {
          parts.push(`${summary.playlistSummary.createdPlaylists} playlists added`);
        }
        if (summary.playlistSummary.mergedPlaylists > 0) {
          parts.push(`${summary.playlistSummary.mergedPlaylists} playlists merged`);
        }
        if (summary.presetsRestored > 0) {
          parts.push(`${summary.presetsRestored} presets restored`);
        }
        if (summary.quotaReached) {
          parts.push('browser storage quota reached');
        }

        showNotice(
          parts.length > 0
            ? `ZIP restore: ${parts.join(' · ')}`
            : 'ZIP backup matched existing library (no changes)',
          6000,
        );
        return { ok: true, summary };
      } catch (err) {
        const msg =
          err instanceof Error && err.message ? err.message : 'Could not restore ZIP backup.';
        showNotice(msg, 5500);
        return { ok: false, error: msg };
      } finally {
        setZipBusy(false);
      }
    },
    [showNotice, zipBusy],
  );

  const handleClearPendingTracks = useCallback(
    (playlistId: string) => {
      const target = playlistsRef.current.find((p) => p.id === playlistId);
      const count = target?.pendingTracks?.length || 0;
      if (!target || count === 0) return;
      setConfirmRequest({
        title: `Dismiss ${count} pending track${count === 1 ? '' : 's'}?`,
        message: `Clear waiting file references from "${target.name}"?`,
        detail: 'Djukebox will stop auto-linking these tracks if you import those audio files later.',
        confirmLabel: 'Clear Pending',
        tone: 'warning',
        onConfirm: () => {
          setPlaylists((prev) =>
            prev.map((p) => {
              if (p.id !== playlistId) return p;
              const updated: Playlist = {
                ...p,
                pendingTracks: undefined,
                updatedAt: Date.now(),
              };
              void savePlaylistRecord(updated);
              return updated;
            }),
          );
        },
      });
    },
    [],
  );

  const handleRemoveTrackFromPlaylist = (playlistId: string, index: number) => {
    const targetPlaylist = playlistsRef.current.find((p) => p.id === playlistId);
    if (!targetPlaylist) return;
    const targetTrackId = targetPlaylist.trackIds[index];
    const targetTrack = tracksRef.current.find((t) => t.id === targetTrackId);

    setConfirmRequest({
      title: `Remove "${targetTrack?.title || 'track'}" from "${targetPlaylist.name}"?`,
      message: 'This only removes the song from this playlist.',
      detail: 'The audio file will remain available in All Local Tracks.',
      confirmLabel: 'Remove',
      tone: 'danger',
      onConfirm: () => {
        setPlaylists((prev) =>
          prev.map((p) => {
            if (p.id !== playlistId) return p;
            const nextIds = [...p.trackIds];
            if (index >= 0 && index < nextIds.length) {
              nextIds.splice(index, 1);
            }
            const updated = { ...p, trackIds: nextIds, updatedAt: Date.now() };
            void savePlaylistRecord(updated);
            return updated;
          }),
        );
      },
    });
  };

  const handleMoveTrackInPlaylist = (playlistId: string, fromIdx: number, toIdx: number) => {
    setPlaylists((prev) =>
      prev.map((p) => {
        if (p.id !== playlistId) return p;
        if (toIdx < 0 || toIdx >= p.trackIds.length) return p;
        const nextIds = [...p.trackIds];
        const [moved] = nextIds.splice(fromIdx, 1);
        nextIds.splice(toIdx, 0, moved);
        const updated = { ...p, trackIds: nextIds, updatedAt: Date.now() };
        void savePlaylistRecord(updated);
        return updated;
      }),
    );
  };

  const handleRemoveLibraryTrack = (trackId: string) => {
    const targetTrack = tracksRef.current.find((t) => t.id === trackId);
    if (!targetTrack) return;

    setConfirmRequest({
      title: `Delete "${targetTrack.title}" from library?`,
      message: 'This permanently removes the saved audio file from browser storage.',
      detail: 'It will also be removed from any custom playlists containing it.',
      confirmLabel: 'Delete Track',
      tone: 'danger',
      onConfirm: () => {
        const remainingTracks = tracksRef.current.filter((t) => t.id !== trackId);
        if (activeTrackId === trackId) {
          const audio = audioEngine.getPlayerAudio();
          if (audio) {
            audio.pause();
            audio.removeAttribute('src');
            audio.load();
          }
          setIsPlaying(false);
          setCurrentTime(0);
          const nextPool = hideSamples
            ? remainingTracks.filter((t) => !t.isDemo)
            : remainingTracks;
          const nextActive = nextPool[0] || null;
          setActiveTrackId(nextActive ? nextActive.id : null);
          setDuration(nextActive ? nextActive.duration : 0);
        }

        if (targetTrack.audioUrl.startsWith('blob:')) {
          URL.revokeObjectURL(targetTrack.audioUrl);
        }
        if (targetTrack.coverUrl?.startsWith('blob:')) {
          URL.revokeObjectURL(targetTrack.coverUrl);
        }

        setTracks(remainingTracks);
        void deleteTrackRecord(trackId);
        setPlaylists((prev) =>
          prev.map((p) => {
            if (!p.trackIds.includes(trackId)) return p;
            const updated = {
              ...p,
              trackIds: p.trackIds.filter((id) => id !== trackId),
              updatedAt: Date.now(),
            };
            void savePlaylistRecord(updated);
            return updated;
          }),
        );
        showNotice(`Deleted "${targetTrack.title}" from library`, 3000);
      },
    });
  };

  // Visualizer preset handlers
  const handleSelectEffect = (effect: VisualizerEffectId) => {
    setActiveEffect(effect);
    const matching = allPresets.find((p) => p.effect === effect);
    if (matching) {
      setSelectedPresetId(matching.id);
      setActiveParams(matching.params);
    }
  };

  const handleApplyPreset = (preset: VisualizerPreset) => {
    setSelectedPresetId(preset.id);
    setActiveEffect(preset.effect);
    setActiveParams({ ...preset.params });
  };

  const handleSaveCustomPreset = (name: string) => {
    const newPreset: VisualizerPreset = {
      id: `preset-custom-${Date.now()}`,
      name,
      effect: activeEffect,
      isBuiltIn: false,
      params: { ...activeParams },
    };
    setCustomPresets((prev) => [...prev, newPreset]);
    setSelectedPresetId(newPreset.id);
    void saveVisualizerPresetRecord(newPreset);
  };

  const handleDeleteCustomPreset = (id: string) => {
    const targetPreset = customPresetsRef.current.find((p) => p.id === id);
    if (!targetPreset) return;
    setConfirmRequest({
      title: `Delete preset "${targetPreset.name}"?`,
      message: 'This permanently deletes your saved custom visualizer preset.',
      confirmLabel: 'Delete Preset',
      tone: 'danger',
      onConfirm: () => {
        setCustomPresets((prev) => prev.filter((p) => p.id !== id));
        void deleteVisualizerPresetRecord(id);
        const fallback =
          BUILT_IN_VISUALIZER_PRESETS.find((p) => p.effect === activeEffect) ||
          BUILT_IN_VISUALIZER_PRESETS[0];
        setSelectedPresetId(fallback.id);
        setActiveParams(fallback.params);
        showNotice(`Deleted preset "${targetPreset.name}"`, 3000);
      },
    });
  };

  const handleAdjustLyricsOffset = (trackId: string, offsetSeconds: number) => {
    setTracks((prev) =>
      prev.map((t) => {
        if (t.id !== trackId || !t.lyrics) return t;
        const updatedLyrics = { ...t.lyrics, offsetSeconds };
        void updateTrackMetadataInDb(trackId, { lyrics: updatedLyrics }).then(reportDbWriteFailure);
        return { ...t, lyrics: updatedLyrics };
      }),
    );
  };

  const navItems: Array<{ id: AppView; label: string }> = [
    { id: 'player', label: 'Player' },
    { id: 'playlists', label: 'Playlists' },
    { id: 'dj', label: 'DJ Deck' },
  ];

  return (
    <div
      className="h-dvh flex flex-col overflow-hidden bg-[#F6F6F4] dark:bg-[#090A0D] text-[#121316] dark:text-[#F2F3F5]"
      onDragOver={(e) => {
        e.preventDefault();
        setIsDraggingFiles(true);
      }}
      onDragLeave={(e) => {
        if (e.currentTarget === e.target) setIsDraggingFiles(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setIsDraggingFiles(false);
        void collectDroppedFiles(e.dataTransfer).then((dropped) => {
          if (dropped.length > 0) {
            void importLocalFiles(dropped);
          }
        });
      }}
    >
      {/* Hidden local file & folder pickers */}
      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*"
        multiple
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void importLocalFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />
      <input
        ref={folderInputRef}
        type="file"
        multiple
        webkitdirectory=""
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            void importLocalFiles(e.target.files);
          }
          e.target.value = '';
        }}
      />

      {/* 3-Zone Top Bar Contract */}
      <header className="h-14 shrink-0 px-4 sm:px-6 border-b border-neutral-200 dark:border-white/10 bg-white dark:bg-[#0E1015] flex items-center justify-between gap-4 md:gap-8">
        {/* Zone 1: Single-line Wordmark */}
        <button
          type="button"
          onClick={() => setView('player')}
          className="text-lg font-extrabold tracking-tight text-neutral-950 dark:text-white whitespace-nowrap shrink-0 font-display"
        >
          Djukebox
        </button>

        {/* Zone 2: 4 Clean Single-Line Nav Links (Desktop & Tablet) */}
        <nav className="hidden md:flex items-center gap-6 lg:gap-7">
          {navItems.map((item) => {
            const active = view === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setView(item.id)}
                className={`relative py-4 text-sm font-medium whitespace-nowrap shrink-0 transition-colors ${
                  active
                    ? 'text-neutral-950 dark:text-white'
                    : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
                }`}
              >
                {item.label}
                {active && (
                  <span className="absolute bottom-0 left-0 right-0 h-0.5 bg-[#E05A2B] rounded-full" />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Primary Action + Install + Theme Switch */}
        <div className="flex items-center gap-2 sm:gap-2.5 shrink-0">
          <PWAInstallButton />

          <button
            type="button"
            onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            aria-label={theme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'}
            className="p-2 rounded-lg text-neutral-600 dark:text-neutral-300 hover:bg-neutral-100 dark:hover:bg-white/10 transition-colors shrink-0"
          >
            {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="flex items-center gap-1.5 px-3 sm:px-3.5 py-2 rounded-lg text-xs font-semibold bg-[#E05A2B] text-white hover:bg-[#c94d22] transition-colors whitespace-nowrap shrink-0"
          >
            <Upload className="w-3.5 h-3.5" />
            <span>Add Music</span>
          </button>
        </div>
      </header>

      {/* Separate Mobile Navigation Ribbon */}
      <nav
        aria-label="Mobile navigation"
        className="flex md:hidden shrink-0 items-center justify-around border-b border-neutral-200 dark:border-white/10 bg-neutral-50 dark:bg-[#0B0D12] px-2 overflow-x-auto"
      >
        {navItems.map((item) => {
          const active = view === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => setView(item.id)}
              className={`relative flex-1 py-2.5 px-2 text-xs font-semibold text-center whitespace-nowrap transition-colors ${
                active
                  ? 'text-neutral-950 dark:text-white'
                  : 'text-neutral-500 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200'
              }`}
            >
              {item.label}
              {active && (
                <span className="absolute bottom-0 left-3 right-3 h-0.5 bg-[#E05A2B] rounded-full" />
              )}
            </button>
          );
        })}
      </nav>

      {/* Main Viewport: keep tabs mounted so each remembers its exact state */}
      <main className="flex-1 min-h-0 overflow-hidden relative">
        <div className={view === 'player' ? 'h-full' : 'hidden'} aria-hidden={view !== 'player'}>
          <PlayerView
            isDark={theme === 'dark'}
            isActiveTab={view === 'player'}
            tracks={playerTracks}
            playlists={playlists}
            activeTrack={activeTrack}
            activePlaylistId={activePlaylistId}
            queueFilter={queueFilter}
            isPlaying={isPlaying}
            currentTime={currentTime}
            duration={duration}
            volume={volume}
            shuffle={shuffle}
            repeatMode={repeatMode}
            lyricsLoading={lyricsLoading}
            coverLoadingId={coverLoadingId}
            activeEffect={activeEffect}
            activeParams={activeParams}
            presets={allPresets}
            selectedPresetId={selectedPresetId}
            vizControlsOpen={vizControlsOpen}
            onSelectTrack={handleSelectTrack}
            onChangeQueueFilter={setQueueFilter}
            onTogglePlay={handleTogglePlay}
            onPrev={handlePrevTrack}
            onNext={handleNextTrack}
            onSeek={handleSeek}
            onVolumeChange={handleVolumeChange}
            onToggleShuffle={() => setShuffle((s) => !s)}
            onCycleRepeat={() =>
              setRepeatMode((m) => (m === 'all' ? 'one' : m === 'one' ? 'off' : 'all'))
            }
            onSearchLyrics={(id, artist, title, album) => {
              const tr = tracks.find((t) => t.id === id);
              void lookupLyricsForTrack(id, artist, title, album, tr?.duration || 0, true);
            }}
            onAdjustLyricsOffset={handleAdjustLyricsOffset}
            onRefreshCoverArt={(id) => {
              const tr = tracksRef.current.find((t) => t.id === id);
              if (tr) {
                void lookupInternetCoverForTrack(tr, {
                  manual: true,
                  bypassCache: true,
                  preferLyricsMetadata: Boolean(tr.lyrics?.found),
                });
              }
            }}
            onAddTrackToPlaylist={handleAddTrackToPlaylist}
            onTriggerUploadFiles={() => fileInputRef.current?.click()}
            onTriggerUploadFolder={() => folderInputRef.current?.click()}
            onToggleVizControls={() => setVizControlsOpen((o) => !o)}
            onSelectEffect={handleSelectEffect}
            onUpdateParams={(patch) => setActiveParams((p) => ({ ...p, ...patch }))}
            onApplyPreset={handleApplyPreset}
            onSavePreset={handleSaveCustomPreset}
            onDeletePreset={handleDeleteCustomPreset}
          />
        </div>

        <div className={view === 'dj' ? 'h-full' : 'hidden'} aria-hidden={view !== 'dj'}>
          <DjModeView tracks={tracks} hydrated={hydrated} isActive={view === 'dj'} />
        </div>

        <div className={view === 'playlists' ? 'h-full' : 'hidden'} aria-hidden={view !== 'playlists'}>
          <PlaylistView
            tracks={tracks}
            playlists={playlists}
            hydrated={hydrated}
            hideSamples={hideSamples}
            onToggleHideSamples={() => setHideSamples((prev) => !prev)}
            activeTrackId={activeTrackId}
            activePlaylistId={activePlaylistId}
            isPlaying={isPlaying}
            onPlayTrack={(tid, plId) => {
              handleSelectTrack(tid, plId);
              setView('player');
            }}
            onCreatePlaylist={handleCreatePlaylist}
            onRenamePlaylist={handleRenamePlaylist}
            onDeletePlaylist={handleDeletePlaylist}
            onAddTrackToPlaylist={handleAddTrackToPlaylist}
            onRemoveTrackFromPlaylist={handleRemoveTrackFromPlaylist}
            onMoveTrackInPlaylist={handleMoveTrackInPlaylist}
            onRemoveLibraryTrack={handleRemoveLibraryTrack}
            onTriggerUploadFiles={() => fileInputRef.current?.click()}
            onTriggerUploadFolder={() => folderInputRef.current?.click()}
            onExportPlaylists={handleExportPlaylists}
            onImportPlaylists={handleImportPlaylists}
            onExportZipBackup={handleExportZipBackup}
            onImportZipBackup={handleImportZipBackup}
            customPresetsCount={customPresets.length}
            zipBusy={zipBusy}
            onClearPendingTracks={handleClearPendingTracks}
          />
        </div>

        {/* Import Toast */}
        {importNotice && (
          <div className="absolute bottom-5 right-5 z-40 px-4 py-2.5 rounded-lg bg-neutral-900 dark:bg-white text-white dark:text-neutral-950 text-xs font-medium shadow-lg">
            {importNotice}
          </div>
        )}

        {/* Offline Indicator */}
        <OfflineIndicator />

        {/* Confirmation Modal for Delete Actions */}
        <ConfirmModal request={confirmRequest} onClose={() => setConfirmRequest(null)} />

        {/* Drag-and-Drop Overlay */}
        {isDraggingFiles && (
          <div className="absolute inset-0 z-50 bg-neutral-950/75 flex items-center justify-center pointer-events-none">
            <div className="px-8 py-6 rounded-xl border-2 border-dashed border-[#E05A2B] bg-white dark:bg-[#111319] text-center">
              <p className="text-base font-bold text-neutral-950 dark:text-white">
                Drop Local Audio Files
              </p>
              <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
                MP3, FLAC, WAV, OGG, M4A · Automatic cover art & lyrics lookup
              </p>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
