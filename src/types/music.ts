export type CoverSource = 'embedded' | 'folder' | 'internet' | 'generated' | 'none';

export interface SyncedLyricWord {
  time: number; // seconds
  text: string;
}

export interface SyncedLyricLine {
  time: number; // seconds
  text: string;
  words?: SyncedLyricWord[];
}

export interface TrackLyrics {
  found: boolean;
  synced: SyncedLyricLine[];
  plain: string | null;
  source: string | null;
  instrumental: boolean;
  offsetSeconds: number;
  resolvedArtist?: string | null;
  resolvedTitle?: string | null;
  resolvedAlbum?: string | null;
}

export interface PlaylistTrackFingerprint {
  id: string;
  fingerprint?: string;
  fileName: string;
  fileSize?: number;
  title: string;
  artist: string;
  album: string;
  duration: number;
  isDemo?: boolean;
}

export interface Track {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number; // seconds
  bpm: number;
  fileName: string;
  fileSize?: number;
  fingerprint?: string;
  folderPath: string;
  audioUrl: string;
  coverUrl: string | null;
  coverSource: CoverSource;
  lyrics: TrackLyrics | null;
  waveformPeaks: number[];
  isDemo?: boolean;
  addedAt: number;
}

export interface Playlist {
  id: string;
  name: string;
  trackIds: string[];
  pendingTracks?: PlaylistTrackFingerprint[];
  createdAt: number;
  updatedAt: number;
}

export type VisualizerEffectId =
  | 'iron-slime'
  | 'oscilloscope'
  | 'ink-water'
  | 'dendrogram'
  | 'rainbow-waveforms'
  | 'circular-rgb';

export interface VisualizerParams {
  sensitivity: number; // 0.3 - 2.5
  smoothing: number; // 0.1 - 0.95
  speed: number; // 0.2 - 2.5
  complexity: number; // 0.2 - 1.5
  glow: number; // 0.0 - 1.5
  primaryColor: string;
  secondaryColor: string;
  autoOrbit: boolean;
  zoom: number; // 0.6 - 1.6
  xyMode?: boolean; // for oscilloscope
}

export interface VisualizerPreset {
  id: string;
  name: string;
  effect: VisualizerEffectId;
  isBuiltIn: boolean;
  params: VisualizerParams;
}

export type AppView = 'player' | 'dj' | 'playlists';

export type RepeatMode = 'off' | 'all' | 'one';

export type DjDeckId = 'A' | 'B';

export interface SamplerPadInfo {
  id: string;
  name: string;
  shortcut: string;
  isCustom: boolean;
  duration: number;
}
