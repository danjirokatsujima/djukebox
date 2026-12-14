import type {
  AppView,
  Playlist,
  RepeatMode,
  Track,
  TrackLyrics,
  VisualizerEffectId,
  VisualizerParams,
  VisualizerPreset,
} from '../types/music';

const DB_NAME = 'djukebox_db';
const DB_VERSION = 2;
const STORE_TRACKS = 'tracks';
const STORE_AUDIO_BLOBS = 'audio_blobs';
const STORE_PLAYLISTS = 'playlists';
const STORE_PRESETS = 'presets';

export interface StoredTrackRecord {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  bpm: number;
  fileName: string;
  fileSize?: number;
  fingerprint?: string;
  folderPath: string;
  audioBlob?: Blob;
  coverBlob?: Blob;
  coverUrl?: string | null;
  coverSource: Track['coverSource'];
  lyrics: TrackLyrics | null;
  waveformPeaks: number[];
  isDemo?: boolean;
  addedAt: number;
}

interface StoredAudioBlobRecord {
  id: string;
  audioBlob: Blob;
}

export interface DbWriteResult {
  ok: boolean;
  quotaExceeded?: boolean;
  notFound?: boolean;
  error?: string;
}

export function isStorageQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name: unknown }).name) : '';
  const code = 'code' in err ? Number((err as { code: unknown }).code) : 0;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22;
}

let dbPromise: Promise<IDBDatabase> | null = null;
const trackWriteQueue = new Map<string, Promise<unknown>>();

function enqueueTrackWrite<T>(id: string, task: () => Promise<T>): Promise<T> {
  const prev = trackWriteQueue.get(id) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  const cleanup = next.finally(() => {
    if (trackWriteQueue.get(id) === cleanup) {
      trackWriteQueue.delete(id);
    }
  });
  trackWriteQueue.set(id, cleanup);
  return next;
}

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);

    req.onupgradeneeded = () => {
      const db = req.result;
      const tx = req.transaction;

      if (!db.objectStoreNames.contains(STORE_TRACKS)) {
        db.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDIO_BLOBS)) {
        db.createObjectStore(STORE_AUDIO_BLOBS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PLAYLISTS)) {
        db.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }

      // Migrate v1 records that bundled audioBlob directly inside STORE_TRACKS
      if (tx && db.objectStoreNames.contains(STORE_TRACKS) && db.objectStoreNames.contains(STORE_AUDIO_BLOBS)) {
        const tracksStore = tx.objectStore(STORE_TRACKS);
        const audioStore = tx.objectStore(STORE_AUDIO_BLOBS);
        const cursorReq = tracksStore.openCursor();
        cursorReq.onsuccess = () => {
          const cursor = cursorReq.result;
          if (!cursor) return;
          const rec = cursor.value as StoredTrackRecord | undefined;
          if (rec && rec.audioBlob) {
            audioStore.put({ id: rec.id, audioBlob: rec.audioBlob });
            const { audioBlob: _stripped, ...metaOnly } = rec;
            cursor.update(metaOnly);
          }
          cursor.continue();
        };
      }
    };

    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        db.close();
        dbPromise = null;
      };
      db.onclose = () => {
        dbPromise = null;
      };
      resolve(db);
    };

    req.onerror = () => {
      dbPromise = null;
      reject(req.error || new Error('Failed to open IndexedDB'));
    };

    req.onblocked = () => {
      dbPromise = null;
      reject(new Error('IndexedDB upgrade blocked by another open tab'));
    };
  });

  return dbPromise;
}

export async function requestPersistentStorage(): Promise<boolean> {
  try {
    if (typeof navigator === 'undefined' || !navigator.storage?.persist) {
      return false;
    }
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function saveTrackRecordStrict(record: StoredTrackRecord): Promise<void> {
  return enqueueTrackWrite(record.id, async () => {
    const db = await openDb();
    const { audioBlob, ...metaOnly } = record;

    await new Promise<void>((resolve, reject) => {
      const stores = audioBlob ? [STORE_TRACKS, STORE_AUDIO_BLOBS] : [STORE_TRACKS];
      const tx = db.transaction(stores, 'readwrite');
      tx.objectStore(STORE_TRACKS).put(metaOnly);
      if (audioBlob) {
        tx.objectStore(STORE_AUDIO_BLOBS).put({ id: record.id, audioBlob });
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error || new Error('Failed to save track to IndexedDB'));
      tx.onabort = () => reject(tx.error || new Error('IndexedDB storage transaction aborted'));
    });
  });
}

export async function saveTrackRecord(record: StoredTrackRecord): Promise<DbWriteResult> {
  try {
    await saveTrackRecordStrict(record);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      quotaExceeded: isStorageQuotaError(err),
      error: err instanceof Error ? err.message : 'Failed to save track to browser storage',
    };
  }
}

export async function updateTrackMetadataInDb(
  id: string,
  patch: Partial<StoredTrackRecord>,
): Promise<DbWriteResult> {
  return enqueueTrackWrite(id, async () => {
    try {
      const db = await openDb();
      const { audioBlob: _ignoredAudio, ...metaPatch } = patch;
      let notFound = false;

      await new Promise<void>((resolve, reject) => {
        const tx = db.transaction(STORE_TRACKS, 'readwrite');
        const store = tx.objectStore(STORE_TRACKS);
        const getReq = store.get(id);

        getReq.onsuccess = () => {
          const existing = getReq.result as StoredTrackRecord | undefined;
          if (!existing) {
            notFound = true;
            return;
          }
          const { audioBlob: _legacyAudio, ...cleanExisting } = existing;
          store.put({ ...cleanExisting, ...metaPatch });
        };

        getReq.onerror = () => reject(getReq.error || new Error('Failed to read track metadata'));
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error || new Error('Failed to update track metadata'));
        tx.onabort = () => reject(tx.error || new Error('Track metadata update aborted'));
      });

      if (notFound) {
        return { ok: false, notFound: true, error: 'Track record not found in storage' };
      }
      return { ok: true };
    } catch (err) {
      return {
        ok: false,
        quotaExceeded: isStorageQuotaError(err),
        error: err instanceof Error ? err.message : 'Failed to save track metadata',
      };
    }
  });
}

export async function loadAllTrackRecords(): Promise<StoredTrackRecord[]> {
  try {
    const db = await openDb();
    return await new Promise<StoredTrackRecord[]>((resolve, reject) => {
      const hasAudioStore = db.objectStoreNames.contains(STORE_AUDIO_BLOBS);
      const stores = hasAudioStore ? [STORE_TRACKS, STORE_AUDIO_BLOBS] : [STORE_TRACKS];
      const tx = db.transaction(stores, 'readonly');

      let tracks: StoredTrackRecord[] = [];
      let audioRecords: StoredAudioBlobRecord[] = [];

      const tracksReq = tx.objectStore(STORE_TRACKS).getAll();
      tracksReq.onsuccess = () => {
        tracks = (tracksReq.result as StoredTrackRecord[]) || [];
      };
      tracksReq.onerror = () => reject(tracksReq.error);

      if (hasAudioStore) {
        const audioReq = tx.objectStore(STORE_AUDIO_BLOBS).getAll();
        audioReq.onsuccess = () => {
          audioRecords = (audioReq.result as StoredAudioBlobRecord[]) || [];
        };
        audioReq.onerror = () => reject(audioReq.error);
      }

      tx.oncomplete = () => {
        const audioMap = new Map<string, Blob>();
        for (const entry of audioRecords) {
          if (entry?.id && entry.audioBlob) {
            audioMap.set(entry.id, entry.audioBlob);
          }
        }
        resolve(
          tracks.map((rec) => {
            const audioBlob = audioMap.get(rec.id) || rec.audioBlob;
            return audioBlob ? { ...rec, audioBlob } : rec;
          }),
        );
      };
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    return [];
  }
}

export async function deleteTrackRecord(id: string): Promise<void> {
  return enqueueTrackWrite(id, async () => {
    try {
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const hasAudioStore = db.objectStoreNames.contains(STORE_AUDIO_BLOBS);
        const stores = hasAudioStore ? [STORE_TRACKS, STORE_AUDIO_BLOBS] : [STORE_TRACKS];
        const tx = db.transaction(stores, 'readwrite');
        tx.objectStore(STORE_TRACKS).delete(id);
        if (hasAudioStore) {
          tx.objectStore(STORE_AUDIO_BLOBS).delete(id);
        }
        tx.oncomplete = () => resolve();
        tx.onerror = () => reject(tx.error);
        tx.onabort = () => reject(tx.error);
      });
    } catch {
      // Ignore
    }
  });
}

export async function savePlaylistRecord(playlist: Playlist): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
      tx.objectStore(STORE_PLAYLISTS).put(playlist);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function loadAllPlaylists(): Promise<Playlist[]> {
  try {
    const db = await openDb();
    return await new Promise<Playlist[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readonly');
      const req = tx.objectStore(STORE_PLAYLISTS).getAll();
      req.onsuccess = () => resolve((req.result as Playlist[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deletePlaylistRecord(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
      tx.objectStore(STORE_PLAYLISTS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function saveVisualizerPresetRecord(preset: VisualizerPreset): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PRESETS, 'readwrite');
      tx.objectStore(STORE_PRESETS).put(preset);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function loadCustomVisualizerPresets(): Promise<VisualizerPreset[]> {
  try {
    const db = await openDb();
    return await new Promise<VisualizerPreset[]>((resolve, reject) => {
      const tx = db.transaction(STORE_PRESETS, 'readonly');
      const req = tx.objectStore(STORE_PRESETS).getAll();
      req.onsuccess = () => resolve((req.result as VisualizerPreset[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteVisualizerPresetRecord(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PRESETS, 'readwrite');
      tx.objectStore(STORE_PRESETS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

const THEME_KEY = 'djukebox_theme';
const VIEW_KEY = 'djukebox_active_view';
const PLAYER_STATE_KEY = 'djukebox_player_state';
const PLAYLISTS_STATE_KEY = 'djukebox_playlists_state';
const DJ_STATE_KEY = 'djukebox_dj_state';

export function loadSavedTheme(): 'light' | 'dark' {
  try {
    const val = localStorage.getItem(THEME_KEY);
    if (val === 'light' || val === 'dark') return val;
  } catch {
    // Ignore
  }
  return 'dark';
}

export function saveThemePreference(theme: 'light' | 'dark'): void {
  try {
    localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore
  }
}

export function loadSavedView(): AppView {
  try {
    const val = localStorage.getItem(VIEW_KEY);
    if (val === 'player' || val === 'dj' || val === 'playlists') return val;
  } catch {
    // Ignore
  }
  return 'player';
}

export function saveActiveView(view: AppView): void {
  try {
    localStorage.setItem(VIEW_KEY, view);
  } catch {
    // Ignore
  }
}

export interface PersistedPlayerState {
  activeTrackId: string | null;
  activePlaylistId: string | null;
  queueFilter: string;
  shuffle: boolean;
  repeatMode: RepeatMode;
  volume: number;
  vizControlsOpen: boolean;
  selectedPresetId: string;
  activeEffect: VisualizerEffectId;
  activeParams: VisualizerParams;
}

export function loadPersistedPlayerState(): Partial<PersistedPlayerState> {
  try {
    const raw = localStorage.getItem(PLAYER_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedPlayerState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePersistedPlayerState(state: PersistedPlayerState): void {
  try {
    localStorage.setItem(PLAYER_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore
  }
}

export interface PersistedPlaylistsTabState {
  selectedPlaylistId: string;
  searchQuery: string;
  hideSamples?: boolean;
}

export function loadPersistedPlaylistsTabState(): Partial<PersistedPlaylistsTabState> {
  try {
    const raw = localStorage.getItem(PLAYLISTS_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedPlaylistsTabState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePersistedPlaylistsTabState(state: PersistedPlaylistsTabState): void {
  try {
    localStorage.setItem(PLAYLISTS_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore
  }
}

export interface PersistedDeckState {
  trackId: string;
  pitchRate: number;
  keyLock: boolean;
  eqLow: number;
  eqMid: number;
  eqHigh: number;
  killLow: boolean;
  killMid: boolean;
  killHigh: boolean;
  colorFilter: number;
  volume: number;
}

export interface PersistedDjTabState {
  deckA: Partial<PersistedDeckState>;
  deckB: Partial<PersistedDeckState>;
  crossfader: number;
  crossfaderCurve: 'smooth' | 'cut';
  samplerVol: number;
}

export function loadPersistedDjTabState(): Partial<PersistedDjTabState> {
  try {
    const raw = localStorage.getItem(DJ_STATE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Partial<PersistedDjTabState>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

export function savePersistedDjTabState(state: PersistedDjTabState): void {
  try {
    localStorage.setItem(DJ_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore
  }
}
