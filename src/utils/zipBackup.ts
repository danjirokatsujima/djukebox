import { strFromU8, strToU8, unzip, zip, type AsyncZippable } from 'fflate';
import type {
  CoverSource,
  Playlist,
  Track,
  TrackLyrics,
  VisualizerPreset,
} from '../types/music';
import { generateFallbackPeaks } from './audioMetadata';
import {
  computeTrackFingerprint,
  mergeImportedPlaylistsBundle,
  serializePlaylistsBundle,
  type ExportedPlaylistPayload,
  type PlaylistImportSummary,
} from './playlistSync';
import {
  loadAllTrackRecords,
  savePlaylistRecord,
  saveTrackRecordStrict,
  saveVisualizerPresetRecord,
  type StoredTrackRecord,
} from './storage';

export interface ZipBackupTrackEntry {
  id: string;
  title: string;
  artist: string;
  album: string;
  duration: number;
  bpm: number;
  fileName: string;
  fileSize?: number;
  mimeType?: string;
  fingerprint?: string;
  folderPath: string;
  coverUrl?: string | null;
  coverMimeType?: string;
  coverSource: CoverSource;
  lyrics: TrackLyrics | null;
  waveformPeaks: number[];
  addedAt: number;
  audioPath: string;
  coverPath?: string;
}

export interface ZipBackupManifest {
  version: 1;
  app: 'djukebox';
  exportedAt: string;
  tracks: ZipBackupTrackEntry[];
  playlists: ExportedPlaylistPayload[];
  presets: VisualizerPreset[];
}

export interface ZipExportResult {
  fileName: string;
  trackCount: number;
  playlistCount: number;
  presetCount: number;
  totalBytes: number;
}

export interface ZipImportSummary {
  tracksRestored: number;
  tracksSkippedDupes: number;
  presetsRestored: number;
  presetsSkippedDupes: number;
  playlistSummary: PlaylistImportSummary;
  quotaReached: boolean;
}

function norm(value: string | undefined | null): string {
  return (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function sanitizeArchiveName(name: string): string {
  return (name || 'track.audio')
    .replace(/[/\\?%*:|"<>]/g, '_')
    .replace(/\s+/g, '_')
    .slice(0, 120);
}

function extFromMime(mime?: string): string {
  const lower = (mime || '').toLowerCase();
  if (lower.includes('png')) return 'png';
  if (lower.includes('webp')) return 'webp';
  if (lower.includes('gif')) return 'gif';
  return 'jpg';
}

function guessAudioMime(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.flac')) return 'audio/flac';
  if (lower.endsWith('.wav')) return 'audio/wav';
  if (lower.endsWith('.ogg') || lower.endsWith('.opus')) return 'audio/ogg';
  if (lower.endsWith('.m4a') || lower.endsWith('.aac')) return 'audio/mp4';
  if (lower.endsWith('.webm')) return 'audio/webm';
  if (lower.endsWith('.aiff')) return 'audio/aiff';
  return 'application/octet-stream';
}

function zipAsync(data: AsyncZippable): Promise<Uint8Array<ArrayBuffer>> {
  return new Promise((resolve, reject) => {
    zip(data, { level: 0 }, (err, out) => {
      if (err) reject(err);
      else resolve(out);
    });
  });
}

function unzipAsync(bytes: Uint8Array): Promise<Record<string, Uint8Array<ArrayBuffer>>> {
  return new Promise((resolve, reject) => {
    unzip(bytes, (err, files) => {
      if (err) reject(err);
      else resolve(files);
    });
  });
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name: unknown }).name) : '';
  const code = 'code' in err ? Number((err as { code: unknown }).code) : 0;
  return name === 'QuotaExceededError' || name === 'NS_ERROR_DOM_QUOTA_REACHED' || code === 22;
}

export async function exportFullZipBackup(params: {
  tracks: Track[];
  playlists: Playlist[];
  customPresets: VisualizerPreset[];
  onProgress?: (message: string) => void;
}): Promise<ZipExportResult> {
  const { tracks, playlists, customPresets, onProgress } = params;

  onProgress?.('Reading stored audio files...');
  const storedRecords = await loadAllTrackRecords();
  const recordById = new Map<string, StoredTrackRecord>(
    storedRecords.map((r) => [r.id, r]),
  );

  const localTracks = tracks.filter((t) => !t.isDemo);
  const manifestTracks: ZipBackupTrackEntry[] = [];
  const archiveFiles: AsyncZippable = {};
  const seenFingerprints = new Set<string>();

  for (let i = 0; i < localTracks.length; i++) {
    const tr = localTracks[i];
    const fp =
      tr.fingerprint ||
      computeTrackFingerprint({
        id: tr.id,
        fileName: tr.fileName,
        fileSize: tr.fileSize,
        title: tr.title,
        artist: tr.artist,
        duration: tr.duration,
        isDemo: false,
      });

    if (seenFingerprints.has(fp)) {
      continue;
    }
    seenFingerprints.add(fp);

    onProgress?.(`Packing track ${i + 1} of ${localTracks.length}...`);

    const rec = recordById.get(tr.id);
    let audioBlob = rec?.audioBlob;
    if (!audioBlob && tr.audioUrl) {
      try {
        const res = await fetch(tr.audioUrl);
        if (res.ok) audioBlob = await res.blob();
      } catch {
        audioBlob = undefined;
      }
    }
    if (!audioBlob) continue;

    const idxPrefix = String(manifestTracks.length + 1).padStart(4, '0');
    const audioPath = `audio/${idxPrefix}_${sanitizeArchiveName(tr.fileName || `${tr.title}.audio`)}`;
    const audioBytes = new Uint8Array(await audioBlob.arrayBuffer());
    archiveFiles[audioPath] = [audioBytes, { level: 0 }];

    let coverBlob = rec?.coverBlob;
    if (!coverBlob && tr.coverUrl?.startsWith('blob:')) {
      try {
        const res = await fetch(tr.coverUrl);
        if (res.ok) coverBlob = await res.blob();
      } catch {
        coverBlob = undefined;
      }
    }

    let coverPath: string | undefined;
    let coverMimeType: string | undefined;
    if (coverBlob && coverBlob.size > 0) {
      coverMimeType = coverBlob.type || 'image/jpeg';
      coverPath = `covers/${idxPrefix}.${extFromMime(coverMimeType)}`;
      const coverBytes = new Uint8Array(await coverBlob.arrayBuffer());
      archiveFiles[coverPath] = [coverBytes, { level: 0 }];
    }

    const persistedCoverUrl =
      tr.coverUrl && !tr.coverUrl.startsWith('blob:') ? tr.coverUrl : null;

    manifestTracks.push({
      id: tr.id,
      title: tr.title,
      artist: tr.artist,
      album: tr.album,
      duration: tr.duration,
      bpm: tr.bpm,
      fileName: tr.fileName,
      fileSize: tr.fileSize || audioBlob.size,
      mimeType: audioBlob.type || guessAudioMime(tr.fileName),
      fingerprint: fp,
      folderPath: tr.folderPath,
      coverUrl: persistedCoverUrl,
      ...(coverMimeType ? { coverMimeType } : {}),
      coverSource: tr.coverSource,
      lyrics: tr.lyrics,
      waveformPeaks: tr.waveformPeaks,
      addedAt: tr.addedAt,
      audioPath,
      ...(coverPath ? { coverPath } : {}),
    });
  }

  const exportedPlaylists = serializePlaylistsBundle(playlists, tracks).playlists;
  const exportedPresets = customPresets.filter((p) => !p.isBuiltIn);

  const manifest: ZipBackupManifest = {
    version: 1,
    app: 'djukebox',
    exportedAt: new Date().toISOString(),
    tracks: manifestTracks,
    playlists: exportedPlaylists,
    presets: exportedPresets,
  };

  archiveFiles['manifest.json'] = [strToU8(JSON.stringify(manifest, null, 2)), { level: 6 }];

  onProgress?.('Finalizing ZIP archive...');
  const zipBytes = await zipAsync(archiveFiles);
  const zipBlob = new Blob([zipBytes], { type: 'application/zip' });

  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `djukebox-backup-${dateStamp}.zip`;
  const url = URL.createObjectURL(zipBlob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1500);

  return {
    fileName,
    trackCount: manifestTracks.length,
    playlistCount: exportedPlaylists.length,
    presetCount: exportedPresets.length,
    totalBytes: zipBlob.size,
  };
}

function findExactTrackDuplicate(entry: ZipBackupTrackEntry, library: Track[]): Track | null {
  for (const t of library) {
    if (t.isDemo) continue;
    if (entry.id && t.id === entry.id) return t;
    if (entry.fingerprint && t.fingerprint && t.fingerprint === entry.fingerprint) return t;
    if (
      entry.fileName &&
      norm(t.fileName) === norm(entry.fileName) &&
      entry.fileSize &&
      t.fileSize === entry.fileSize
    ) {
      return t;
    }
    if (
      entry.fileName &&
      norm(t.fileName) === norm(entry.fileName) &&
      norm(t.title) === norm(entry.title) &&
      (entry.duration <= 0 || t.duration <= 0 || Math.abs(t.duration - entry.duration) <= 1.5)
    ) {
      return t;
    }
  }
  return null;
}

export async function importFullZipBackup(params: {
  file: File;
  existingTracks: Track[];
  existingPlaylists: Playlist[];
  existingPresets: VisualizerPreset[];
  onProgress?: (message: string) => void;
}): Promise<{
  addedTracks: Track[];
  nextPlaylists: Playlist[];
  changedPlaylists: Playlist[];
  addedPresets: VisualizerPreset[];
  summary: ZipImportSummary;
}> {
  const { file, existingTracks, existingPlaylists, existingPresets, onProgress } = params;

  onProgress?.('Reading ZIP archive...');
  const rawBuffer = new Uint8Array(await file.arrayBuffer());
  const extracted = await unzipAsync(rawBuffer);

  const manifestRaw = extracted['manifest.json'];
  if (!manifestRaw) {
    throw new Error('Invalid backup archive: missing manifest.json.');
  }

  let manifest: ZipBackupManifest;
  try {
    manifest = JSON.parse(strFromU8(manifestRaw)) as ZipBackupManifest;
  } catch {
    throw new Error('Could not parse manifest.json inside ZIP backup.');
  }

  if (!manifest || manifest.app !== 'djukebox' || manifest.version !== 1) {
    throw new Error('Unrecognized backup format. Please select a Djukebox ZIP backup.');
  }

  const workingTracks = [...existingTracks];
  const addedTracks: Track[] = [];
  let tracksSkippedDupes = 0;
  let quotaReached = false;

  const manifestTrackList = Array.isArray(manifest.tracks) ? manifest.tracks : [];
  for (let i = 0; i < manifestTrackList.length; i++) {
    const entry = manifestTrackList[i];
    if (!entry || !entry.audioPath) continue;

    onProgress?.(`Restoring track ${i + 1} of ${manifestTrackList.length}...`);

    const dupe = findExactTrackDuplicate(entry, workingTracks);
    if (dupe) {
      tracksSkippedDupes += 1;
      continue;
    }

    const audioBytes = extracted[entry.audioPath];
    if (!audioBytes || audioBytes.byteLength === 0) continue;

    const audioBlob = new Blob([audioBytes.slice()], {
      type: entry.mimeType || guessAudioMime(entry.fileName || ''),
    });

    let coverBlob: Blob | undefined;
    if (entry.coverPath && extracted[entry.coverPath]) {
      const cBytes = extracted[entry.coverPath];
      if (cBytes.byteLength > 0) {
        coverBlob = new Blob([cBytes.slice()], {
          type: entry.coverMimeType || 'image/jpeg',
        });
      }
    }

    const newId =
      entry.id && !workingTracks.some((t) => t.id === entry.id)
        ? entry.id
        : `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

    const fileSize = entry.fileSize || audioBlob.size;
    const fingerprint =
      entry.fingerprint ||
      computeTrackFingerprint({
        id: newId,
        fileName: entry.fileName,
        fileSize,
        title: entry.title,
        artist: entry.artist,
        duration: entry.duration,
        isDemo: false,
      });

    const persistedCoverUrl =
      entry.coverUrl && !entry.coverUrl.startsWith('blob:') ? entry.coverUrl : null;
    const peaks =
      Array.isArray(entry.waveformPeaks) && entry.waveformPeaks.length > 0
        ? entry.waveformPeaks
        : generateFallbackPeaks();

    try {
      await saveTrackRecordStrict({
        id: newId,
        title: entry.title || entry.fileName || 'Untitled Track',
        artist: entry.artist || 'Unknown Artist',
        album: entry.album || '',
        duration: Number.isFinite(entry.duration) ? entry.duration : 0,
        bpm: Number.isFinite(entry.bpm) && entry.bpm > 0 ? entry.bpm : 120,
        fileName: entry.fileName || 'track.audio',
        fileSize,
        fingerprint,
        folderPath: entry.folderPath || '',
        audioBlob,
        ...(coverBlob ? { coverBlob } : {}),
        ...(persistedCoverUrl ? { coverUrl: persistedCoverUrl } : {}),
        coverSource: entry.coverSource || (coverBlob ? 'embedded' : 'none'),
        lyrics: entry.lyrics || null,
        waveformPeaks: peaks,
        isDemo: false,
        addedAt: Number.isFinite(entry.addedAt) ? entry.addedAt : Date.now(),
      });
    } catch (err) {
      if (isQuotaError(err)) {
        quotaReached = true;
        break;
      }
      throw err;
    }

    const restoredTrack: Track = {
      id: newId,
      title: entry.title || entry.fileName || 'Untitled Track',
      artist: entry.artist || 'Unknown Artist',
      album: entry.album || '',
      duration: Number.isFinite(entry.duration) ? entry.duration : 0,
      bpm: Number.isFinite(entry.bpm) && entry.bpm > 0 ? entry.bpm : 120,
      fileName: entry.fileName || 'track.audio',
      fileSize,
      fingerprint,
      folderPath: entry.folderPath || '',
      audioUrl: URL.createObjectURL(audioBlob),
      coverUrl: coverBlob ? URL.createObjectURL(coverBlob) : persistedCoverUrl,
      coverSource: entry.coverSource || (coverBlob ? 'embedded' : 'none'),
      lyrics: entry.lyrics || null,
      waveformPeaks: peaks,
      isDemo: false,
      addedAt: Number.isFinite(entry.addedAt) ? entry.addedAt : Date.now(),
    };

    addedTracks.push(restoredTrack);
    workingTracks.unshift(restoredTrack);
  }

  // Restore custom visualizer presets with duplicate guardrails
  const addedPresets: VisualizerPreset[] = [];
  let presetsSkippedDupes = 0;
  const workingPresets = [...existingPresets];
  const manifestPresets = Array.isArray(manifest.presets) ? manifest.presets : [];

  for (const preset of manifestPresets) {
    if (!preset || !preset.name || !preset.effect || !preset.params) continue;
    const isDupe = workingPresets.some(
      (p) =>
        p.id === preset.id ||
        (norm(p.name) === norm(preset.name) && p.effect === preset.effect),
    );
    if (isDupe) {
      presetsSkippedDupes += 1;
      continue;
    }
    const cleanPreset: VisualizerPreset = {
      ...preset,
      isBuiltIn: false,
    };
    await saveVisualizerPresetRecord(cleanPreset);
    addedPresets.push(cleanPreset);
    workingPresets.push(cleanPreset);
  }

  // Merge playlists against updated library (handles fingerprint matching + dupe guardrails)
  const playlistBundle = {
    version: 1 as const,
    app: 'djukebox' as const,
    exportedAt: manifest.exportedAt,
    playlists: Array.isArray(manifest.playlists) ? manifest.playlists : [],
  };

  const { nextPlaylists, changedPlaylists, summary: playlistSummary } =
    mergeImportedPlaylistsBundle(playlistBundle, existingPlaylists, workingTracks);

  for (const pl of changedPlaylists) {
    await savePlaylistRecord(pl);
  }

  return {
    addedTracks,
    nextPlaylists,
    changedPlaylists,
    addedPresets,
    summary: {
      tracksRestored: addedTracks.length,
      tracksSkippedDupes,
      presetsRestored: addedPresets.length,
      presetsSkippedDupes,
      playlistSummary,
      quotaReached,
    },
  };
}
