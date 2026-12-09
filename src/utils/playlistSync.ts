import type { Playlist, PlaylistTrackFingerprint, Track } from '../types/music';

export interface ExportedPlaylistPayload {
  id: string;
  name: string;
  createdAt: number;
  updatedAt: number;
  entries: PlaylistTrackFingerprint[];
}

export interface PlaylistSyncBundle {
  version: 1;
  app: 'djukebox';
  exportedAt: string;
  playlists: ExportedPlaylistPayload[];
}

export interface PlaylistImportSummary {
  createdPlaylists: number;
  mergedPlaylists: number;
  unchangedPlaylists: number;
  tracksLinked: number;
  duplicatesSkipped: number;
  pendingTracksCount: number;
  matchedPlaylistId: string | null;
}

function normText(value: string | undefined | null): string {
  return (value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function stripExt(fileName: string): string {
  return normText(fileName).replace(/\.[^/.]+$/, '');
}

function isUsefulText(value: string | undefined | null, ignoreUnknown = false): boolean {
  const n = normText(value);
  if (!n) return false;
  if (ignoreUnknown && (n === 'unknown artist' || n === 'unknown' || n === 'untitled track')) {
    return false;
  }
  return true;
}

export function computeTrackFingerprint(input: {
  id?: string;
  fileName: string;
  fileSize?: number;
  title: string;
  artist: string;
  duration: number;
  isDemo?: boolean;
}): string {
  if (input.isDemo && input.id) {
    return `demo:${input.id}`;
  }
  if (typeof input.fileSize === 'number' && input.fileSize > 0 && isUsefulText(input.fileName)) {
    return `file:${normText(input.fileName)}:${input.fileSize}`;
  }
  const dur = Math.round(Number.isFinite(input.duration) ? input.duration : 0);
  return `meta:${normText(input.artist)}:${normText(input.title)}:${dur}:${stripExt(input.fileName)}`;
}

export function buildTrackFingerprintRef(track: Track): PlaylistTrackFingerprint {
  const fingerprint =
    track.fingerprint ||
    computeTrackFingerprint({
      id: track.id,
      fileName: track.fileName,
      fileSize: track.fileSize,
      title: track.title,
      artist: track.artist,
      duration: track.duration,
      isDemo: track.isDemo,
    });

  return {
    id: track.id,
    fingerprint,
    fileName: track.fileName,
    ...(typeof track.fileSize === 'number' && track.fileSize > 0
      ? { fileSize: track.fileSize }
      : {}),
    title: track.title,
    artist: track.artist,
    album: track.album,
    duration: Math.round((track.duration || 0) * 100) / 100,
    ...(track.isDemo ? { isDemo: true } : {}),
  };
}

function getEntryDedupeKey(ref: PlaylistTrackFingerprint): string {
  if (ref.fingerprint) return `fp:${ref.fingerprint}`;
  if (ref.isDemo && ref.id) return `demo:${ref.id}`;
  if (typeof ref.fileSize === 'number' && ref.fileSize > 0 && isUsefulText(ref.fileName)) {
    return `file:${normText(ref.fileName)}:${ref.fileSize}`;
  }
  if (isUsefulText(ref.fileName)) {
    return `fn:${normText(ref.fileName)}:${Math.round(ref.duration || 0)}`;
  }
  return `meta:${normText(ref.artist)}:${normText(ref.title)}:${Math.round(ref.duration || 0)}`;
}

export function findMatchingTrack(ref: PlaylistTrackFingerprint, library: Track[]): Track | null {
  if (library.length === 0) return null;

  // 1. Exact track ID (handles built-in demos & same-browser re-imports)
  if (ref.id) {
    const byId = library.find((t) => t.id === ref.id);
    if (byId) return byId;
  }

  // 2. Exact fingerprint match
  if (ref.fingerprint) {
    const byFp = library.find((t) => t.fingerprint && t.fingerprint === ref.fingerprint);
    if (byFp) return byFp;
  }

  const refFileName = normText(ref.fileName);
  const refStem = stripExt(ref.fileName);
  const refTitle = normText(ref.title);
  const refArtist = normText(ref.artist);

  // 3. Exact fileName + fileSize
  if (refFileName && typeof ref.fileSize === 'number' && ref.fileSize > 0) {
    const byFileAndSize = library.find(
      (t) => normText(t.fileName) === refFileName && t.fileSize === ref.fileSize,
    );
    if (byFileAndSize) return byFileAndSize;
  }

  // 4. Exact fileName + compatible duration (for legacy tracks saved without fileSize)
  if (refFileName) {
    const byFileAndDur = library.find((t) => {
      if (normText(t.fileName) !== refFileName) return false;
      if (ref.duration <= 0 || t.duration <= 0) return true;
      return Math.abs(t.duration - ref.duration) <= 2.5;
    });
    if (byFileAndDur) return byFileAndDur;
  }

  // 5. Normalized artist + title + duration
  if (isUsefulText(refArtist, true) && isUsefulText(refTitle, true)) {
    const byMeta = library.find((t) => {
      if (normText(t.artist) !== refArtist || normText(t.title) !== refTitle) return false;
      if (ref.duration <= 0 || t.duration <= 0) return true;
      return Math.abs(t.duration - ref.duration) <= 3;
    });
    if (byMeta) return byMeta;
  }

  // 6. Normalized filename stem + matching title & duration (e.g. re-encoded FLAC <-> MP3)
  if (refStem && isUsefulText(refTitle, true)) {
    const byStemAndTitle = library.find((t) => {
      if (stripExt(t.fileName) !== refStem || normText(t.title) !== refTitle) return false;
      if (ref.duration <= 0 || t.duration <= 0) return true;
      return Math.abs(t.duration - ref.duration) <= 2.5;
    });
    if (byStemAndTitle) return byStemAndTitle;
  }

  return null;
}

export function findDuplicateLibraryTrack(
  file: File,
  meta: { title: string; artist: string; duration: number; folderPath: string },
  existingTracks: Track[],
): Track | null {
  const incomingName = normText(file.name);
  const incomingSize = file.size;
  const incomingTitle = normText(meta.title);
  const incomingArtist = normText(meta.artist);
  const incomingFolder = normText(meta.folderPath);

  for (const t of existingTracks) {
    if (t.isDemo) continue;

    // Exact file name + exact byte size is virtually certain duplicate
    if (incomingSize > 0 && t.fileSize === incomingSize && normText(t.fileName) === incomingName) {
      return t;
    }

    // Legacy record (no fileSize stored yet): require matching filename + folder OR matching metadata + duration
    if (normText(t.fileName) === incomingName) {
      const sameFolder = incomingFolder && normText(t.folderPath) === incomingFolder;
      const sameDur =
        meta.duration > 0 && t.duration > 0 ? Math.abs(t.duration - meta.duration) <= 1.5 : false;
      const sameMeta =
        isUsefulText(incomingTitle, true) &&
        normText(t.title) === incomingTitle &&
        (!isUsefulText(incomingArtist, true) || normText(t.artist) === incomingArtist);

      if (sameFolder || (sameDur && sameMeta)) {
        return t;
      }
    }
  }

  return null;
}

export function dedupePlaylistTrackIds(trackIds: string[]): { ids: string[]; removedCount: number } {
  const seen = new Set<string>();
  const ids: string[] = [];
  let removedCount = 0;

  for (const id of trackIds) {
    if (typeof id !== 'string' || !id) continue;
    if (seen.has(id)) {
      removedCount += 1;
      continue;
    }
    seen.add(id);
    ids.push(id);
  }

  return { ids, removedCount };
}

export function serializePlaylistsBundle(
  playlists: Playlist[],
  tracks: Track[],
): PlaylistSyncBundle {
  const trackMap = new Map(tracks.map((t) => [t.id, t]));

  const exportedPlaylists: ExportedPlaylistPayload[] = playlists.map((pl) => {
    const seenKeys = new Set<string>();
    const seenIds = new Set<string>();
    const entries: PlaylistTrackFingerprint[] = [];

    for (const tid of pl.trackIds) {
      if (seenIds.has(tid)) continue;
      const tr = trackMap.get(tid);
      if (!tr) continue;
      const ref = buildTrackFingerprintRef(tr);
      const key = getEntryDedupeKey(ref);
      if (seenKeys.has(key)) continue;
      seenIds.add(tid);
      seenKeys.add(key);
      entries.push(ref);
    }

    for (const pending of pl.pendingTracks || []) {
      const key = getEntryDedupeKey(pending);
      if (seenKeys.has(key)) continue;
      seenKeys.add(key);
      entries.push(pending);
    }

    return {
      id: pl.id,
      name: pl.name.trim(),
      createdAt: pl.createdAt,
      updatedAt: pl.updatedAt,
      entries,
    };
  });

  return {
    version: 1,
    app: 'djukebox',
    exportedAt: new Date().toISOString(),
    playlists: exportedPlaylists,
  };
}

export function triggerPlaylistsDownload(bundle: PlaylistSyncBundle): string {
  const dateStamp = new Date().toISOString().slice(0, 10);
  const fileName = `djukebox-playlists-${dateStamp}.json`;
  const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return fileName;
}

function normalizeImportedEntry(raw: unknown): PlaylistTrackFingerprint | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const fileName = typeof obj.fileName === 'string' ? obj.fileName : '';
  const title = typeof obj.title === 'string' ? obj.title : '';
  const artist = typeof obj.artist === 'string' ? obj.artist : 'Unknown Artist';
  const album = typeof obj.album === 'string' ? obj.album : '';
  const duration = typeof obj.duration === 'number' && Number.isFinite(obj.duration) ? obj.duration : 0;
  const id = typeof obj.id === 'string' ? obj.id : '';
  const fingerprint = typeof obj.fingerprint === 'string' ? obj.fingerprint : undefined;
  const fileSize =
    typeof obj.fileSize === 'number' && Number.isFinite(obj.fileSize) && obj.fileSize > 0
      ? obj.fileSize
      : undefined;
  const isDemo = Boolean(obj.isDemo);

  if (!id && !fingerprint && !fileName && !title) return null;

  return {
    id,
    ...(fingerprint ? { fingerprint } : {}),
    fileName,
    ...(fileSize ? { fileSize } : {}),
    title: title || fileName || 'Untitled Track',
    artist,
    album,
    duration,
    ...(isDemo ? { isDemo: true } : {}),
  };
}

export function mergeImportedPlaylistsBundle(
  rawJson: unknown,
  existingPlaylists: Playlist[],
  libraryTracks: Track[],
): {
  nextPlaylists: Playlist[];
  changedPlaylists: Playlist[];
  summary: PlaylistImportSummary;
} {
  if (!rawJson || typeof rawJson !== 'object') {
    throw new Error('Invalid playlist bundle file.');
  }

  const root = rawJson as Record<string, unknown>;
  if (root.app !== 'djukebox' || root.version !== 1 || !Array.isArray(root.playlists)) {
    throw new Error('Unrecognized file format. Please choose a Djukebox playlist JSON export.');
  }

  // Defensive clone & dedupe existing playlists first
  const working: Playlist[] = existingPlaylists.map((pl) => ({
    ...pl,
    trackIds: dedupePlaylistTrackIds(pl.trackIds).ids,
    pendingTracks: pl.pendingTracks ? [...pl.pendingTracks] : undefined,
  }));

  const changedIds = new Set<string>();
  const trackMap = new Map(libraryTracks.map((t) => [t.id, t]));

  let createdPlaylists = 0;
  let mergedPlaylists = 0;
  let unchangedPlaylists = 0;
  let tracksLinked = 0;
  let duplicatesSkipped = 0;
  let pendingTracksCount = 0;
  let firstMatchedPlaylistId: string | null = null;

  for (const rawPl of root.playlists) {
    if (!rawPl || typeof rawPl !== 'object') continue;
    const obj = rawPl as Record<string, unknown>;
    const rawName = typeof obj.name === 'string' ? obj.name.trim() : '';
    if (!rawName) continue;

    const rawId = typeof obj.id === 'string' && obj.id.trim() ? obj.id.trim() : '';
    const createdAt =
      typeof obj.createdAt === 'number' && Number.isFinite(obj.createdAt)
        ? obj.createdAt
        : Date.now();
    const updatedAt =
      typeof obj.updatedAt === 'number' && Number.isFinite(obj.updatedAt)
        ? obj.updatedAt
        : Date.now();

    const rawEntries = Array.isArray(obj.entries) ? obj.entries : [];
    const normalizedEntries: PlaylistTrackFingerprint[] = [];
    const seenIncomingKeys = new Set<string>();

    for (const rawEntry of rawEntries) {
      const entry = normalizeImportedEntry(rawEntry);
      if (!entry) continue;
      const key = getEntryDedupeKey(entry);
      if (seenIncomingKeys.has(key)) {
        duplicatesSkipped += 1;
        continue;
      }
      seenIncomingKeys.add(key);
      normalizedEntries.push(entry);
    }

    // Match existing playlist by exact ID first, then case-insensitive trimmed name
    const existingIdx = working.findIndex(
      (p) => (rawId && p.id === rawId) || normText(p.name) === normText(rawName),
    );

    if (existingIdx !== -1) {
      const existing = working[existingIdx];
      if (!firstMatchedPlaylistId) firstMatchedPlaylistId = existing.id;

      const existingIdSet = new Set(existing.trackIds);
      const existingFpKeys = new Set<string>();
      for (const tid of existing.trackIds) {
        const tr = trackMap.get(tid);
        if (tr) {
          existingFpKeys.add(getEntryDedupeKey(buildTrackFingerprintRef(tr)));
        }
      }

      const nextIds = [...existing.trackIds];
      const nextPending: PlaylistTrackFingerprint[] = [];
      const seenPendingKeys = new Set<string>();

      // Re-check any existing pending entries against current library first
      for (const pEntry of existing.pendingTracks || []) {
        const matched = findMatchingTrack(pEntry, libraryTracks);
        if (matched) {
          const matchedKey = getEntryDedupeKey(buildTrackFingerprintRef(matched));
          if (!existingIdSet.has(matched.id) && !existingFpKeys.has(matchedKey)) {
            existingIdSet.add(matched.id);
            existingFpKeys.add(matchedKey);
            nextIds.push(matched.id);
            tracksLinked += 1;
          }
        } else {
          const pKey = getEntryDedupeKey(pEntry);
          if (!seenPendingKeys.has(pKey) && !existingFpKeys.has(pKey)) {
            seenPendingKeys.add(pKey);
            nextPending.push(pEntry);
          }
        }
      }

      let addedHere = 0;
      let pendingAddedHere = 0;

      for (const entry of normalizedEntries) {
        const entryKey = getEntryDedupeKey(entry);
        const matched = findMatchingTrack(entry, libraryTracks);
        if (matched) {
          const matchedKey = getEntryDedupeKey(buildTrackFingerprintRef(matched));
          if (existingIdSet.has(matched.id) || existingFpKeys.has(matchedKey)) {
            duplicatesSkipped += 1;
            continue;
          }
          existingIdSet.add(matched.id);
          existingFpKeys.add(matchedKey);
          nextIds.push(matched.id);
          addedHere += 1;
          tracksLinked += 1;
        } else if (existingFpKeys.has(entryKey) || seenPendingKeys.has(entryKey)) {
          duplicatesSkipped += 1;
        } else {
          seenPendingKeys.add(entryKey);
          nextPending.push(entry);
          pendingAddedHere += 1;
        }
      }

      pendingTracksCount += nextPending.length;

      const resolvedPendingCount =
        (existing.pendingTracks?.length || 0) !== nextPending.length || addedHere > 0;

      if (addedHere > 0 || pendingAddedHere > 0 || resolvedPendingCount) {
        const updated: Playlist = {
          ...existing,
          trackIds: nextIds,
          pendingTracks: nextPending.length > 0 ? nextPending : undefined,
          updatedAt: Math.max(existing.updatedAt, updatedAt, Date.now()),
        };
        working[existingIdx] = updated;
        changedIds.add(updated.id);
        mergedPlaylists += 1;
      } else {
        unchangedPlaylists += 1;
      }
    } else {
      // Brand new playlist
      const nextIds: string[] = [];
      const nextIdSet = new Set<string>();
      const nextFpKeys = new Set<string>();
      const nextPending: PlaylistTrackFingerprint[] = [];
      const seenPendingKeys = new Set<string>();

      for (const entry of normalizedEntries) {
        const entryKey = getEntryDedupeKey(entry);
        const matched = findMatchingTrack(entry, libraryTracks);
        if (matched) {
          const matchedKey = getEntryDedupeKey(buildTrackFingerprintRef(matched));
          if (nextIdSet.has(matched.id) || nextFpKeys.has(matchedKey)) {
            duplicatesSkipped += 1;
            continue;
          }
          nextIdSet.add(matched.id);
          nextFpKeys.add(matchedKey);
          nextIds.push(matched.id);
          tracksLinked += 1;
        } else if (!seenPendingKeys.has(entryKey)) {
          seenPendingKeys.add(entryKey);
          nextPending.push(entry);
        } else {
          duplicatesSkipped += 1;
        }
      }

      pendingTracksCount += nextPending.length;

      const newId =
        rawId && !working.some((p) => p.id === rawId)
          ? rawId
          : `pl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

      const created: Playlist = {
        id: newId,
        name: rawName,
        trackIds: nextIds,
        ...(nextPending.length > 0 ? { pendingTracks: nextPending } : {}),
        createdAt,
        updatedAt: Math.max(updatedAt, Date.now()),
      };

      working.unshift(created);
      changedIds.add(created.id);
      if (!firstMatchedPlaylistId) firstMatchedPlaylistId = created.id;
      createdPlaylists += 1;
    }
  }

  return {
    nextPlaylists: working,
    changedPlaylists: working.filter((p) => changedIds.has(p.id)),
    summary: {
      createdPlaylists,
      mergedPlaylists,
      unchangedPlaylists,
      tracksLinked,
      duplicatesSkipped,
      pendingTracksCount,
      matchedPlaylistId: firstMatchedPlaylistId,
    },
  };
}

export function reconcilePlaylistsWithLibrary(
  playlists: Playlist[],
  libraryTracks: Track[],
): {
  nextPlaylists: Playlist[];
  changedPlaylists: Playlist[];
  linkedCount: number;
} {
  const trackMap = new Map(libraryTracks.map((t) => [t.id, t]));
  const changedPlaylists: Playlist[] = [];
  let linkedCount = 0;

  const nextPlaylists = playlists.map((pl) => {
    const deduped = dedupePlaylistTrackIds(pl.trackIds);
    const hasPending = Boolean(pl.pendingTracks && pl.pendingTracks.length > 0);
    if (!hasPending && deduped.removedCount === 0) {
      return pl;
    }

    const nextIds = [...deduped.ids];
    const idSet = new Set(nextIds);
    const fpSet = new Set<string>();
    for (const id of nextIds) {
      const tr = trackMap.get(id);
      if (tr) fpSet.add(getEntryDedupeKey(buildTrackFingerprintRef(tr)));
    }

    const stillPending: PlaylistTrackFingerprint[] = [];
    let resolvedHere = 0;

    for (const entry of pl.pendingTracks || []) {
      const matched = findMatchingTrack(entry, libraryTracks);
      if (matched) {
        const fpKey = getEntryDedupeKey(buildTrackFingerprintRef(matched));
        if (!idSet.has(matched.id) && !fpSet.has(fpKey)) {
          idSet.add(matched.id);
          fpSet.add(fpKey);
          nextIds.push(matched.id);
          resolvedHere += 1;
          linkedCount += 1;
        }
      } else {
        stillPending.push(entry);
      }
    }

    const pendingChanged = (pl.pendingTracks?.length || 0) !== stillPending.length;
    if (deduped.removedCount > 0 || resolvedHere > 0 || pendingChanged) {
      const updated: Playlist = {
        ...pl,
        trackIds: nextIds,
        pendingTracks: stillPending.length > 0 ? stillPending : undefined,
        updatedAt: resolvedHere > 0 ? Date.now() : pl.updatedAt,
      };
      changedPlaylists.push(updated);
      return updated;
    }

    return pl;
  });

  return { nextPlaylists, changedPlaylists, linkedCount };
}
