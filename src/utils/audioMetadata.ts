import { parseBlob } from 'music-metadata';
import type { CoverSource, SyncedLyricLine, SyncedLyricWord, TrackLyrics } from '../types/music';

export interface ParsedFileResult {
  title: string;
  artist: string;
  album: string;
  duration: number;
  bpm: number;
  coverBlob: Blob | null;
  coverUrl: string | null;
  coverSource: CoverSource;
  embeddedLyrics: string | null;
}

const PREFERRED_COVER_NAMES = ['cover', 'folder', 'front', 'album', 'artwork', 'art', 'thumb'];
const PLACEHOLDER_META_RE = /^(unknown(\s+(artist|album|track))?|various\s+artists?|v\.?a\.?|n\/a|none|untitled(\s+track)?|null)$/i;

function normalizeImageMime(format?: string): string {
  const lower = (format || '').trim().toLowerCase();
  if (!lower) return 'image/jpeg';
  if (lower === 'jpg' || lower === 'jpeg' || lower === 'image/jpg') return 'image/jpeg';
  if (lower === 'png') return 'image/png';
  if (lower === 'webp') return 'image/webp';
  if (lower === 'gif') return 'image/gif';
  if (lower.startsWith('image/')) return lower;
  return 'image/jpeg';
}

export function getFolderPath(file: File): string {
  const f = file as File & { _relativePath?: string; webkitRelativePath?: string };
  const rel = (f._relativePath || f.webkitRelativePath || '').replace(/\\/g, '/').replace(/^\/+/, '');
  if (!rel || !rel.includes('/')) return '';
  const idx = rel.lastIndexOf('/');
  return rel.slice(0, idx);
}

function findFolderCover(folderImagesMap: Map<string, File>, folderPath: string): File | undefined {
  if (folderImagesMap.size === 0) return undefined;
  let current = folderPath;
  while (true) {
    const found = folderImagesMap.get(current);
    if (found) return found;
    if (!current) break;
    const slashIdx = current.lastIndexOf('/');
    current = slashIdx === -1 ? '' : current.slice(0, slashIdx);
  }
  return undefined;
}

export function indexFolderImages(files: File[]): Map<string, File> {
  const byFolder = new Map<string, File[]>();
  for (const file of files) {
    // Ignore hidden dotfiles / macOS resource fork files like "._cover.jpg"
    if (file.name.startsWith('.') || file.size < 256) continue;
    if (!file.type.startsWith('image/') && !/\.(jpg|jpeg|png|webp|gif)$/i.test(file.name)) {
      continue;
    }
    const folder = getFolderPath(file);
    const list = byFolder.get(folder) || [];
    list.push(file);
    byFolder.set(folder, list);
  }

  const chosen = new Map<string, File>();
  for (const [folder, imgs] of byFolder.entries()) {
    const scoreImage = (file: File): number => {
      const base = file.name.replace(/\.[^.]+$/, '').toLowerCase();
      const exactIdx = PREFERRED_COVER_NAMES.indexOf(base);
      if (exactIdx !== -1) return exactIdx;
      const partialIdx = PREFERRED_COVER_NAMES.findIndex((p) => base.includes(p));
      if (partialIdx !== -1) return 20 + partialIdx;
      return 99;
    };

    const sorted = [...imgs].sort((a, b) => {
      const rankDiff = scoreImage(a) - scoreImage(b);
      if (rankDiff !== 0) return rankDiff;
      return b.size - a.size;
    });
    if (sorted[0]) {
      chosen.set(folder, sorted[0]);
    }
  }
  return chosen;
}

function parseFilenameFallback(fileName: string): { title: string; artist: string } {
  const noExt = fileName.replace(/\.[^/.]+$/, '').trim();
  // Strip leading track numbers only when separated cleanly (e.g., "01 - ", "01. ", "01_Song", "01) ")
  // so titles starting with numbers like "7 Rings" or "99 Red Balloons" stay intact.
  const stripped = noExt
    .replace(/^(?:track\s*)?\d{1,3}\s*(?:[-–—.)]+\s*|_+\s*)/i, '')
    .replace(/_/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  const dashSplit = stripped.split(/\s+[-–—]\s+/);
  if (dashSplit.length >= 2 && dashSplit[0].trim() && dashSplit.slice(1).join(' - ').trim()) {
    return {
      artist: dashSplit[0].trim(),
      title: dashSplit.slice(1).join(' - ').trim(),
    };
  }
  return {
    artist: 'Unknown Artist',
    title: stripped || noExt.replace(/_/g, ' ').trim() || 'Untitled Track',
  };
}

export async function parseAudioFileMetadata(
  file: File,
  folderImagesMap: Map<string, File>,
): Promise<ParsedFileResult> {
  const fallback = parseFilenameFallback(file.name);
  const folderPath = getFolderPath(file);

  let title = fallback.title;
  let artist = fallback.artist;
  let album = '';
  let duration = 0;
  let bpm = 0;
  let coverBlob: Blob | null = null;
  let coverUrl: string | null = null;
  let coverSource: CoverSource = 'none';
  let embeddedLyrics: string | null = null;

  try {
    const metadata = await parseBlob(file, { duration: true, skipCovers: false });
    const common = metadata.common;
    const tagTitle = common.title?.trim() || '';
    const tagArtist = common.artist?.trim() || common.albumArtist?.trim() || '';
    const tagAlbum = common.album?.trim() || '';

    if (tagTitle && !PLACEHOLDER_META_RE.test(tagTitle)) {
      title = tagTitle;
    }
    if (tagArtist && !PLACEHOLDER_META_RE.test(tagArtist)) {
      artist = tagArtist;
    }
    if (tagAlbum && !PLACEHOLDER_META_RE.test(tagAlbum)) {
      album = tagAlbum;
    }
    if (metadata.format.duration && Number.isFinite(metadata.format.duration)) {
      duration = metadata.format.duration;
    }
    if (common.bpm && Number.isFinite(common.bpm) && common.bpm > 40 && common.bpm < 240) {
      bpm = Math.round(common.bpm);
    }

    // 1. In-file cover art (prefer Cover (front) when multiple images are embedded)
    const pic =
      common.picture?.find((p) => /front/i.test(p.type || '')) ||
      common.picture?.find((p) => p.data && p.data.length > 0);
    if (pic && pic.data && pic.data.length > 0) {
      const bytes = new Uint8Array(pic.data);
      coverBlob = new Blob([bytes], { type: normalizeImageMime(pic.format) });
      coverUrl = URL.createObjectURL(coverBlob);
      coverSource = 'embedded';
    }

    // Embedded lyrics if any
    if (Array.isArray(common.lyrics) && common.lyrics.length > 0) {
      const firstLyric = common.lyrics[0] as unknown;
      if (typeof firstLyric === 'string' && firstLyric.trim()) {
        embeddedLyrics = firstLyric.trim();
      } else if (firstLyric && typeof firstLyric === 'object') {
        const lyrObj = firstLyric as { text?: string; syncText?: Array<{ text: string; timestamp?: number }> };
        if (Array.isArray(lyrObj.syncText) && lyrObj.syncText.length > 0) {
          embeddedLyrics = lyrObj.syncText
            .map((line) => {
              if (typeof line.timestamp === 'number') {
                const sec = line.timestamp / 1000;
                const mm = Math.floor(sec / 60).toString().padStart(2, '0');
                const ss = (sec % 60).toFixed(2).padStart(5, '0');
                return `[${mm}:${ss}] ${line.text}`;
              }
              return line.text;
            })
            .join('\n');
        } else if (typeof lyrObj.text === 'string' && lyrObj.text.trim()) {
          embeddedLyrics = lyrObj.text.trim();
        }
      }
    }
  } catch {
    // Fallback to filename metadata
  }

  // 2. In-folder cover art fallback (walk folder path up to root)
  if (!coverUrl && folderImagesMap.size > 0) {
    const folderImg = findFolderCover(folderImagesMap, folderPath);
    if (folderImg) {
      coverBlob = folderImg;
      coverUrl = URL.createObjectURL(folderImg);
      coverSource = 'folder';
    }
  }

  return {
    title,
    artist,
    album,
    duration,
    bpm,
    coverBlob,
    coverUrl,
    coverSource,
    embeddedLyrics,
  };
}

export function cleanNonPlaceholder(val?: string | null): string {
  const s = (val || '').trim();
  if (!s || PLACEHOLDER_META_RE.test(s)) return '';
  return s;
}

export function extractLrcTags(raw: string): { artist?: string; title?: string; album?: string } {
  const result: { artist?: string; title?: string; album?: string } = {};
  const lines = raw.split(/\r?\n/);
  for (const line of lines) {
    const arMatch = line.match(/^\s*\[ar:\s*([^\]]+)\]\s*$/i);
    if (arMatch) {
      const val = cleanNonPlaceholder(arMatch[1]);
      if (val) result.artist = val;
    }
    const tiMatch = line.match(/^\s*\[ti:\s*([^\]]+)\]\s*$/i);
    if (tiMatch) {
      const val = cleanNonPlaceholder(tiMatch[1]);
      if (val) result.title = val;
    }
    const alMatch = line.match(/^\s*\[al:\s*([^\]]+)\]\s*$/i);
    if (alMatch) {
      const val = cleanNonPlaceholder(alMatch[1]);
      if (val) result.album = val;
    }
  }
  return result;
}

export interface CoverArtFetchOptions {
  bypassCache?: boolean;
  preferLyricsMetadata?: boolean;
}

export interface CoverArtFetchResult {
  coverUrl: string;
  proxyUrl: string;
  coverBlob: Blob | null;
  source: CoverSource;
  resolvedArtist: string | null;
  resolvedTitle: string | null;
  resolvedAlbum: string | null;
}

export async function fetchInternetCoverArt(
  artist: string,
  title: string,
  album: string,
  lyrics?: TrackLyrics | null,
  options?: CoverArtFetchOptions,
): Promise<CoverArtFetchResult | null> {
  const lrcTags = lyrics?.plain ? extractLrcTags(lyrics.plain) : {};
  const resolvedArtist = cleanNonPlaceholder(lyrics?.resolvedArtist) || lrcTags.artist || '';
  const resolvedTitle = cleanNonPlaceholder(lyrics?.resolvedTitle) || lrcTags.title || '';
  const resolvedAlbum = cleanNonPlaceholder(lyrics?.resolvedAlbum) || lrcTags.album || '';

  const fileArtist = cleanNonPlaceholder(artist);
  const fileTitle = cleanNonPlaceholder(title);
  const fileAlbum = cleanNonPlaceholder(album);

  const preferLyrics = Boolean(options?.preferLyricsMetadata && (resolvedArtist || resolvedTitle || resolvedAlbum));
  const primaryArtist = preferLyrics ? (resolvedArtist || fileArtist) : (fileArtist || resolvedArtist);
  const primaryTitle = preferLyrics ? (resolvedTitle || fileTitle) : (fileTitle || resolvedTitle);
  const primaryAlbum = preferLyrics ? (resolvedAlbum || fileAlbum) : (fileAlbum || resolvedAlbum);

  const secondaryArtist = preferLyrics ? fileArtist : resolvedArtist;
  const secondaryTitle = preferLyrics ? fileTitle : resolvedTitle;
  const secondaryAlbum = preferLyrics ? fileAlbum : resolvedAlbum;

  if (!primaryArtist && !primaryTitle && !primaryAlbum) return null;

  try {
    const params = new URLSearchParams();
    if (primaryArtist) params.set('artist', primaryArtist);
    if (primaryTitle) params.set('title', primaryTitle);
    if (primaryAlbum) params.set('album', primaryAlbum);
    if (secondaryArtist && secondaryArtist.toLowerCase() !== primaryArtist.toLowerCase()) {
      params.set('altArtist', secondaryArtist);
    }
    if (secondaryTitle && secondaryTitle.toLowerCase() !== primaryTitle.toLowerCase()) {
      params.set('altTitle', secondaryTitle);
    }
    if (secondaryAlbum && secondaryAlbum.toLowerCase() !== primaryAlbum.toLowerCase()) {
      params.set('altAlbum', secondaryAlbum);
    }
    if (options?.bypassCache) {
      params.set('fresh', '1');
      params.set('_t', String(Date.now()));
    }

    const fetchOpts: RequestInit | undefined = options?.bypassCache
      ? { cache: 'no-store' }
      : undefined;

    const res = await fetch(`/api/cover-art?${params.toString()}`, fetchOpts);
    if (!res.ok) return null;
    const data = (await res.json()) as {
      found?: boolean;
      url?: string | null;
      artistName?: string | null;
      trackName?: string | null;
      albumName?: string | null;
    };
    if (!data.found || !data.url) return null;

    const matchedArtist = cleanNonPlaceholder(data.artistName) || null;
    const matchedTitle = cleanNonPlaceholder(data.trackName) || null;
    const matchedAlbum = cleanNonPlaceholder(data.albumName) || null;

    // Fetch via proxy into Blob for offline IndexedDB caching
    try {
      const imgRes = await fetch(data.url, fetchOpts);
      if (imgRes.ok) {
        const blob = await imgRes.blob();
        if (blob.size > 0 && blob.type.startsWith('image/')) {
          return {
            coverUrl: URL.createObjectURL(blob),
            proxyUrl: data.url,
            coverBlob: blob,
            source: 'internet',
            resolvedArtist: matchedArtist,
            resolvedTitle: matchedTitle,
            resolvedAlbum: matchedAlbum,
          };
        }
      }
    } catch {
      // Fallback to direct proxy URL if blob fetch fails
    }

    return {
      coverUrl: data.url,
      proxyUrl: data.url,
      coverBlob: null,
      source: 'internet',
      resolvedArtist: matchedArtist,
      resolvedTitle: matchedTitle,
      resolvedAlbum: matchedAlbum,
    };
  } catch {
    return null;
  }
}

export function parseLrcLyrics(raw: string): SyncedLyricLine[] {
  const lines = raw.split(/\r?\n/);
  const parsed: SyncedLyricLine[] = [];
  const timeTagRegex = /\[(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?\]/g;
  const wordTagRegex = /<(\d{1,3}):(\d{2})(?:[.:](\d{1,3}))?>/g;

  const toSeconds = (m: RegExpMatchArray): number => {
    const mins = Number(m[1]);
    const secs = Number(m[2]);
    const fracStr = m[3] || '0';
    const frac = Number(fracStr) / Math.pow(10, fracStr.length);
    return mins * 60 + secs + frac;
  };

  for (const line of lines) {
    const matches = [...line.matchAll(timeTagRegex)];
    if (matches.length === 0) continue;
    const rawBody = line.replace(timeTagRegex, '').trim();

    // Parse optional Enhanced LRC inline word timestamps <mm:ss.xx>
    let words: SyncedLyricWord[] | undefined;
    const wordMatches = [...rawBody.matchAll(wordTagRegex)];
    if (wordMatches.length > 0) {
      const extracted: SyncedLyricWord[] = [];
      for (let i = 0; i < wordMatches.length; i++) {
        const wm = wordMatches[i];
        const wTime = toSeconds(wm);
        const start = (wm.index ?? 0) + wm[0].length;
        const end = i + 1 < wordMatches.length ? (wordMatches[i + 1].index ?? rawBody.length) : rawBody.length;
        const segmentText = rawBody.slice(start, end).trim();
        if (segmentText && Number.isFinite(wTime)) {
          extracted.push({ time: wTime, text: segmentText });
        }
      }
      if (extracted.length > 0) {
        words = extracted;
      }
    }

    const text = rawBody.replace(wordTagRegex, '').replace(/\s+/g, ' ').trim();
    for (const m of matches) {
      const time = toSeconds(m);
      if (Number.isFinite(time)) {
        parsed.push(words ? { time, text, words } : { time, text });
      }
    }
  }

  return parsed.sort((a, b) => a.time - b.time);
}

export async function fetchDynamicLyrics(
  artist: string,
  title: string,
  album: string,
  duration: number,
): Promise<TrackLyrics> {
  const cleanArtist = cleanNonPlaceholder(artist);
  try {
    const params = new URLSearchParams();
    if (cleanArtist) params.set('artist', cleanArtist);
    if (title) params.set('title', title);
    if (album) params.set('album', album);
    if (duration > 0) params.set('duration', String(Math.round(duration)));

    const res = await fetch(`/api/lyrics?${params.toString()}`);
    if (!res.ok) {
      return { found: false, synced: [], plain: null, source: null, instrumental: false, offsetSeconds: 0 };
    }
    const data = (await res.json()) as {
      found?: boolean;
      syncedLyrics?: string | null;
      plainLyrics?: string | null;
      instrumental?: boolean;
      source?: string | null;
      trackName?: string | null;
      artistName?: string | null;
      albumName?: string | null;
    };

    if (!data.found) {
      return { found: false, synced: [], plain: null, source: null, instrumental: false, offsetSeconds: 0 };
    }

    const lrcTags = data.syncedLyrics ? extractLrcTags(data.syncedLyrics) : {};
    const synced = data.syncedLyrics ? parseLrcLyrics(data.syncedLyrics) : [];
    const plain = data.plainLyrics || (synced.length > 0 ? synced.map((l) => l.text).join('\n') : null);

    return {
      found: true,
      synced,
      plain,
      source: data.source || 'LRCLIB',
      instrumental: Boolean(data.instrumental),
      offsetSeconds: 0,
      resolvedArtist: cleanNonPlaceholder(data.artistName) || lrcTags.artist || cleanArtist || null,
      resolvedTitle: cleanNonPlaceholder(data.trackName) || lrcTags.title || cleanNonPlaceholder(title) || null,
      resolvedAlbum: cleanNonPlaceholder(data.albumName) || lrcTags.album || cleanNonPlaceholder(album) || null,
    };
  } catch {
    return { found: false, synced: [], plain: null, source: null, instrumental: false, offsetSeconds: 0 };
  }
}

export async function analyzeAudioBufferPeaksAndBpm(
  blob: Blob,
  audioCtx: AudioContext,
): Promise<{ duration: number; peaks: number[]; bpm: number }> {
  try {
    // Cap decoding for very large files (> 45MB) to keep browser snappy
    if (blob.size > 45 * 1024 * 1024) {
      return { duration: 0, peaks: generateFallbackPeaks(), bpm: 120 };
    }
    const arrayBuffer = await blob.arrayBuffer();
    const audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    const channelData = audioBuffer.getChannelData(0);
    const duration = audioBuffer.duration;
    const peaks = extractWaveformPeaks(channelData, 128);
    const bpm = detectBpmFromChannel(channelData, audioBuffer.sampleRate);
    return { duration, peaks, bpm };
  } catch {
    return { duration: 0, peaks: generateFallbackPeaks(), bpm: 120 };
  }
}

export function extractWaveformPeaks(channelData: Float32Array, numBars: number): number[] {
  const step = Math.max(1, Math.floor(channelData.length / numBars));
  const peaks: number[] = [];
  let maxVal = 0.01;
  for (let i = 0; i < numBars; i++) {
    const start = i * step;
    const end = Math.min(channelData.length, start + step);
    let peak = 0;
    const innerStep = Math.max(1, Math.floor((end - start) / 48));
    for (let j = start; j < end; j += innerStep) {
      const abs = Math.abs(channelData[j]);
      if (abs > peak) peak = abs;
    }
    if (peak > maxVal) maxVal = peak;
    peaks.push(peak);
  }
  return peaks.map((p) => Math.max(0.08, p / maxVal));
}

export function detectBpmFromChannel(channelData: Float32Array, sampleRate: number): number {
  // Analyze up to 45 seconds starting from 15% into the track
  const maxSamples = Math.min(channelData.length, sampleRate * 45);
  const startOffset = Math.min(
    Math.max(0, channelData.length - maxSamples),
    Math.floor(channelData.length * 0.15),
  );

  // Downsample to ~100 Hz energy envelope
  const windowSize = Math.floor(sampleRate / 100);
  const numFrames = Math.floor(maxSamples / windowSize);
  if (numFrames < 200) return 120;

  const energies = new Float32Array(numFrames);
  for (let i = 0; i < numFrames; i++) {
    let sum = 0;
    const base = startOffset + i * windowSize;
    for (let j = 0; j < windowSize; j += 4) {
      const v = channelData[base + j];
      sum += v * v;
    }
    energies[i] = Math.sqrt(sum / (windowSize / 4));
  }

  // Onset flux (positive energy delta)
  const flux = new Float32Array(numFrames);
  for (let i = 1; i < numFrames; i++) {
    const diff = energies[i] - energies[i - 1];
    flux[i] = diff > 0 ? diff : 0;
  }

  // Autocorrelation over BPM 75..170 -> lag in frames (100 fps)
  // lag = 6000 / bpm
  let bestBpm = 120;
  let bestScore = -1;

  for (let bpm = 75; bpm <= 170; bpm++) {
    const lag = 6000 / bpm;
    const lagInt = Math.round(lag);
    let score = 0;
    for (let i = 0; i < numFrames - lagInt; i++) {
      score += flux[i] * flux[i + lagInt];
    }
    // Slight harmonic bias toward 95..140 BPM
    const weight = bpm >= 95 && bpm <= 140 ? 1.08 : 1.0;
    if (score * weight > bestScore) {
      bestScore = score * weight;
      bestBpm = bpm;
    }
  }

  return bestBpm;
}

export function generateFallbackPeaks(seed = 1): number[] {
  const peaks: number[] = [];
  for (let i = 0; i < 128; i++) {
    const v =
      0.35 +
      0.3 * Math.abs(Math.sin(i * 0.23 + seed)) +
      0.25 * Math.abs(Math.cos(i * 0.71 + seed * 2));
    peaks.push(Math.min(1, v));
  }
  return peaks;
}
