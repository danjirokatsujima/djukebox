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
const DB_VERSION = 1;
const STORE_TRACKS = 'tracks';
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

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_TRACKS)) {
        db.createObjectStore(STORE_TRACKS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PLAYLISTS)) {
        db.createObjectStore(STORE_PLAYLISTS, { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains(STORE_PRESETS)) {
        db.createObjectStore(STORE_PRESETS, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

export async function saveTrackRecordStrict(record: StoredTrackRecord): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_TRACKS, 'readwrite');
    tx.objectStore(STORE_TRACKS).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to save track to IndexedDB'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB storage transaction aborted'));
  });
}

export async function saveTrackRecord(record: StoredTrackRecord): Promise<void> {
  try {
    await saveTrackRecordStrict(record);
  } catch {
    // Ignore storage quota issues gracefully
  }
}

export async function updateTrackMetadataInDb(
  id: string,
  patch: Partial<StoredTrackRecord>,
): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      const store = tx.objectStore(STORE_TRACKS);
      const getReq = store.get(id);
      getReq.onsuccess = () => {
        const existing = getReq.result as StoredTrackRecord | undefined;
        if (existing) {
          store.put({ ...existing, ...patch });
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function loadAllTrackRecords(): Promise<StoredTrackRecord[]> {
  try {
    const db = await openDb();
    return await new Promise<StoredTrackRecord[]>((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readonly');
      const req = tx.objectStore(STORE_TRACKS).getAll();
      req.onsuccess = () => resolve((req.result as StoredTrackRecord[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function deleteTrackRecord(id: string): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_TRACKS, 'readwrite');
      tx.objectStore(STORE_TRACKS).delete(id);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore
  }
}

export async function savePlaylistRecord(playlist: Playlist): Promise<void> {
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PLAYLISTS, 'readwrite');
      tx.objectStore(STORE_PLAYLISTS).put(playlist);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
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
