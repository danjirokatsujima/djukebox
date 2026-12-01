import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const USER_AGENT = 'DjukeboxApp/1.0 ( contact@djukebox.local )';

function sanitizeQueryString(val: unknown, maxLen = 160): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen).replace(/[\u0000-\u001F\u007F]/g, '');
}

const PLACEHOLDER_META_RE = /^(unknown(\s+(artist|album|track))?|various\s+artists?|v\.?a\.?|n\/a|none|untitled(\s+track)?|null|track\s*\d*|\d+)$/i;

function cleanMediaText(raw: string): string {
  let s = raw.trim();
  if (!s || PLACEHOLDER_META_RE.test(s)) return '';

  // Remove YouTube "- Topic" suffix on artist names
  s = s.replace(/\s*-\s*Topic$/i, '');
  // Remove bracketed/parenthesized download/video/remaster tags
  s = s.replace(/\[[^\]]*\]/g, ' ');
  s = s.replace(
    /\((?:feat\.?|ft\.?|featuring|with|prod\.?|official\s*(?:music\s*)?(?:video|audio|lyric(?:s)?\s*video|visualizer)|lyric(?:s)?|audio|hd|hq|4k|remaster(?:ed)?(?:\s*\d{4})?|deluxe(?:\s*edition)?|explicit|clean|radio\s*edit|single\s*version|album\s*version|original\s*mix|bonus\s*track|live(?:\s+at\s+[^)]+)?)\b[^)]*\)/gi,
    ' ',
  );
  // Remove trailing "feat. ..." outside parentheses
  s = s.replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.*$/i, '');
  // Normalize separators & whitespace
  s = s.replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
  if (PLACEHOLDER_META_RE.test(s)) return '';
  return s;
}

function normalizeTokens(str: string): string[] {
  return cleanMediaText(str)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 0);
}

function tokenOverlapScore(candidate: string, target: string): number {
  if (!target) return 0;
  const cTokens = normalizeTokens(candidate);
  const tTokens = normalizeTokens(target);
  if (cTokens.length === 0 || tTokens.length === 0) return 0;

  const cJoined = cTokens.join(' ');
  const tJoined = tTokens.join(' ');
  if (cJoined === tJoined) return 1.0;

  const cSet = new Set(cTokens);
  let matched = 0;
  for (const tok of tTokens) {
    if (cSet.has(tok)) matched++;
  }
  const recall = matched / tTokens.length;
  const precision = matched / cTokens.length;
  let score = 0.7 * recall + 0.3 * precision;
  if (cJoined.includes(tJoined) || tJoined.includes(cJoined)) {
    score = Math.max(score, 0.85);
  }
  return score;
}

const PENALTY_VERSION_RE = /\b(karaoke|tribute|cover\s+version|originally\s+performed|made\s+famous|8-?bit|lullaby|ringtone|piano\s+cover)\b/i;

function isAllowedCoverHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'coverartarchive.org' ||
    lower.endsWith('.coverartarchive.org') ||
    lower === 'archive.org' ||
    lower.endsWith('.archive.org') ||
    lower.endsWith('.mzstatic.com')
  );
}

interface LrclibRecord {
  id?: number;
  trackName?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 6000): Promise<T | null> {
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': USER_AGENT,
        Accept: 'application/json',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  }
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true });
  });

  // Dynamic lyrics lookup from open internet sources (LRCLIB + lyrics.ovh fallback)
  app.get('/api/lyrics', async (req, res) => {
    const artist = cleanMediaText(sanitizeQueryString(req.query.artist));
    const title = cleanMediaText(sanitizeQueryString(req.query.title));
    const album = cleanMediaText(sanitizeQueryString(req.query.album));
    const rawDuration = Number(req.query.duration);
    const duration = Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 36000 ? Math.round(rawDuration) : 0;

    if (!title && !artist) {
      res.status(400).json({ found: false, error: 'Missing track title or artist' });
      return;
    }

    // 1. Try LRCLIB exact match if we have artist & title
    if (artist && title) {
      const params = new URLSearchParams({
        artist_name: artist,
        track_name: title,
      });
      if (album) params.set('album_name', album);
      if (duration > 0) params.set('duration', String(duration));

      const exact = await fetchJsonWithTimeout<LrclibRecord>(
        `https://lrclib.net/api/get?${params.toString()}`,
      );
      if (exact && (exact.syncedLyrics || exact.plainLyrics)) {
        res.json({
          found: true,
          syncedLyrics: exact.syncedLyrics || null,
          plainLyrics: exact.plainLyrics || null,
          instrumental: Boolean(exact.instrumental),
          source: 'LRCLIB',
          trackName: exact.trackName || title,
          artistName: exact.artistName || artist,
          albumName: exact.albumName || album || null,
        });
        return;
      }
    }

    // 2. Try LRCLIB search fallback
    const searchQuery = [artist, title].filter(Boolean).join(' ');
    if (searchQuery) {
      const searchParams = new URLSearchParams({ q: searchQuery });
      const results = await fetchJsonWithTimeout<LrclibRecord[]>(
        `https://lrclib.net/api/search?${searchParams.toString()}`,
      );
      if (Array.isArray(results) && results.length > 0) {
        const withLyrics = results.filter((r) => r.syncedLyrics || r.plainLyrics);
        const synced = withLyrics.find((r) => {
          if (!r.syncedLyrics) return false;
          if (duration > 0 && r.duration) {
            return Math.abs(r.duration - duration) <= 12;
          }
          return true;
        });
        const best = synced || withLyrics.find((r) => Boolean(r.syncedLyrics)) || withLyrics[0];
        if (best) {
          res.json({
            found: true,
            syncedLyrics: best.syncedLyrics || null,
            plainLyrics: best.plainLyrics || null,
            instrumental: Boolean(best.instrumental),
            source: 'LRCLIB',
            trackName: best.trackName || title,
            artistName: best.artistName || artist,
            albumName: best.albumName || null,
          });
          return;
        }
      }
    }

    // 3. Fallback to lyrics.ovh (plain text lyrics)
    if (artist && title) {
      const ovh = await fetchJsonWithTimeout<{ lyrics?: string }>(
        `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
        5000,
      );
      if (ovh && typeof ovh.lyrics === 'string' && ovh.lyrics.trim().length > 0) {
        res.json({
          found: true,
          syncedLyrics: null,
          plainLyrics: ovh.lyrics.trim(),
          instrumental: false,
          source: 'Lyrics.ovh',
          trackName: title,
          artistName: artist,
        });
        return;
      }
    }

    res.json({
      found: false,
      syncedLyrics: null,
      plainLyrics: null,
      instrumental: false,
      source: null,
    });
  });

  // Automatic internet cover art lookup (scored iTunes Search API + MusicBrainz/Cover Art Archive)
  app.get('/api/cover-art', async (req, res) => {
    const rawArtist = sanitizeQueryString(req.query.artist);
    const rawTitle = sanitizeQueryString(req.query.title);
    const rawAlbum = sanitizeQueryString(req.query.album);
    const rawAltArtist = sanitizeQueryString(req.query.altArtist);
    const rawAltTitle = sanitizeQueryString(req.query.altTitle);
    const rawAltAlbum = sanitizeQueryString(req.query.altAlbum);

    let artist = cleanMediaText(rawArtist);
    let title = cleanMediaText(rawTitle);
    let album = cleanMediaText(rawAlbum);

    let altArtist = cleanMediaText(rawAltArtist);
    let altTitle = cleanMediaText(rawAltTitle);
    const altAlbum = cleanMediaText(rawAltAlbum);

    // If artist is missing but title looks like "Artist - Title", split it cleanly
    if (!artist && /\s+[-–—]\s+/.test(title)) {
      const parts = title.split(/\s+[-–—]\s+/);
      if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
        artist = cleanMediaText(parts[0]);
        title = cleanMediaText(parts.slice(1).join(' - '));
      }
    }

    if (!altArtist && /\s+[-–—]\s+/.test(altTitle)) {
      const parts = altTitle.split(/\s+[-–—]\s+/);
      if (parts.length >= 2 && parts[0].trim() && parts[1].trim()) {
        altArtist = cleanMediaText(parts[0]);
        altTitle = cleanMediaText(parts.slice(1).join(' - '));
      }
    }

    // Backfill empty primary fields from resolved-lyrics secondary metadata
    if (!artist && altArtist) artist = altArtist;
    if (!title && altTitle) title = altTitle;
    if (!album && altAlbum) album = altAlbum;

    if (!artist && !title && !album) {
      res.status(400).json({ found: false, error: 'Missing search terms' });
      return;
    }

    interface ItunesItem {
      artworkUrl100?: string;
      artistName?: string;
      trackName?: string;
      collectionName?: string;
    }

    const searchCoverForCandidate = async (
      cArtist: string,
      cTitle: string,
      cAlbum: string,
    ): Promise<{ directUrl: string; source: string } | null> => {
      if (!cArtist && !cTitle && !cAlbum) return null;

      const scoreItunesItem = (item: ItunesItem): number => {
        if (!item.artworkUrl100) return -1;
        const aScore = cArtist ? tokenOverlapScore(item.artistName || '', cArtist) : 0;
        const tScore = cTitle ? tokenOverlapScore(item.trackName || '', cTitle) : 0;
        const alScore = cAlbum ? tokenOverlapScore(item.collectionName || '', cAlbum) : 0;

        // Reject clearly wrong artist when artist was supplied
        if (cArtist && aScore < 0.34) return -1;
        // Reject clearly wrong title/album when supplied
        if (cTitle && cAlbum && tScore < 0.28 && alScore < 0.34) return -1;
        if (cTitle && !cAlbum && tScore < 0.35) return -1;
        if (!cTitle && cAlbum && alScore < 0.35) return -1;

        let total = 0;
        if (cArtist) total += aScore * 2.2;
        if (cTitle) total += tScore * 2.0;
        if (cAlbum) total += alScore * 1.4;
        if (!cArtist && cTitle) total += tScore * 1.5;

        const combinedLabel = `${item.trackName || ''} ${item.collectionName || ''} ${item.artistName || ''}`;
        const queryLabel = `${cTitle} ${cAlbum} ${cArtist}`;
        if (PENALTY_VERSION_RE.test(combinedLabel) && !PENALTY_VERSION_RE.test(queryLabel)) {
          total -= 1.8;
        }
        return total;
      };

      const queryItunes = async (term: string, entity: 'song' | 'album'): Promise<ItunesItem | null> => {
        if (!term) return null;
        const params = new URLSearchParams({
          term,
          media: 'music',
          entity,
          limit: '10',
        });
        const data = await fetchJsonWithTimeout<{ results?: ItunesItem[] }>(
          `https://itunes.apple.com/search?${params.toString()}`,
          5500,
        );
        if (!data?.results || data.results.length === 0) return null;

        let bestItem: ItunesItem | null = null;
        let bestScore = 0.45; // minimum confidence threshold
        for (const item of data.results) {
          const sc = scoreItunesItem(item);
          if (sc > bestScore) {
            bestScore = sc;
            bestItem = item;
          }
        }
        return bestItem;
      };

      // Multi-stage iTunes lookup: song -> album -> title-only
      let matchedItunes: ItunesItem | null = null;
      if (cArtist && cTitle) {
        matchedItunes = await queryItunes(`${cArtist} ${cTitle}`, 'song');
      }
      if (!matchedItunes && cArtist && cAlbum) {
        matchedItunes = await queryItunes(`${cArtist} ${cAlbum}`, 'album');
      }
      if (!matchedItunes && cTitle) {
        matchedItunes = await queryItunes(cTitle, 'song');
      }
      if (!matchedItunes && cAlbum) {
        matchedItunes = await queryItunes(cAlbum, 'album');
      }

      if (matchedItunes?.artworkUrl100) {
        const hiRes = matchedItunes.artworkUrl100
          .replace(/^http:\/\//i, 'https://')
          .replace(/100x100bb/i, '600x600bb');
        return { directUrl: hiRes, source: 'iTunes' };
      }

      // 2. MusicBrainz + Cover Art Archive fallback (release search by album, recording search by title)
      const releaseIds: string[] = [];
      const releaseGroupIds: string[] = [];

      if (cAlbum) {
        const mbParts = [`release:"${cAlbum.replace(/"/g, '')}"`];
        if (cArtist) mbParts.push(`artist:"${cArtist.replace(/"/g, '')}"`);
        const mbParams = new URLSearchParams({
          query: mbParts.join(' AND '),
          fmt: 'json',
          limit: '4',
        });
        const mbRel = await fetchJsonWithTimeout<{
          releases?: Array<{ id?: string; 'release-group'?: { id?: string } }>;
        }>(`https://musicbrainz.org/ws/2/release/?${mbParams.toString()}`, 5500);

        for (const rel of mbRel?.releases || []) {
          if (rel.id && /^[a-f0-9-]+$/i.test(rel.id)) releaseIds.push(rel.id);
          if (rel['release-group']?.id && /^[a-f0-9-]+$/i.test(rel['release-group'].id)) {
            releaseGroupIds.push(rel['release-group'].id);
          }
        }
      }

      if (releaseIds.length === 0 && cTitle) {
        const mbParts = [`recording:"${cTitle.replace(/"/g, '')}"`];
        if (cArtist) mbParts.push(`artist:"${cArtist.replace(/"/g, '')}"`);
        const mbParams = new URLSearchParams({
          query: mbParts.join(' AND '),
          fmt: 'json',
          limit: '4',
        });
        const mbRec = await fetchJsonWithTimeout<{
          recordings?: Array<{
            title?: string;
            releases?: Array<{ id?: string; 'release-group'?: { id?: string } }>;
          }>;
        }>(`https://musicbrainz.org/ws/2/recording/?${mbParams.toString()}`, 5500);

        for (const rec of mbRec?.recordings || []) {
          for (const rel of rec.releases || []) {
            if (rel.id && /^[a-f0-9-]+$/i.test(rel.id) && !releaseIds.includes(rel.id)) {
              releaseIds.push(rel.id);
            }
            const rgId = rel['release-group']?.id;
            if (rgId && /^[a-f0-9-]+$/i.test(rgId) && !releaseGroupIds.includes(rgId)) {
              releaseGroupIds.push(rgId);
            }
            if (releaseIds.length >= 4) break;
          }
          if (releaseIds.length >= 4) break;
        }
      }

      const caaCandidates = [
        ...releaseIds.slice(0, 3).map((id) => `https://coverartarchive.org/release/${id}/front-500`),
        ...releaseGroupIds.slice(0, 2).map((id) => `https://coverartarchive.org/release-group/${id}/front-500`),
      ];

      for (const caaUrl of caaCandidates) {
        try {
          const check = await fetch(caaUrl, {
            method: 'HEAD',
            headers: { 'User-Agent': USER_AGENT },
            signal: AbortSignal.timeout(4500),
          });
          if (check.ok) {
            return { directUrl: caaUrl, source: 'Cover Art Archive' };
          }
        } catch {
          // try next release
        }
      }

      return null;
    };

    let result = await searchCoverForCandidate(artist, title, album);

    // If primary metadata didn't match, try canonical metadata resolved from lyrics (when distinct)
    const secArtist = altArtist || artist;
    const secTitle = altTitle || title;
    const secAlbum = altAlbum || album;
    const hasDistinctAlt =
      (altArtist && altArtist.toLowerCase() !== artist.toLowerCase()) ||
      (altTitle && altTitle.toLowerCase() !== title.toLowerCase()) ||
      (altAlbum && altAlbum.toLowerCase() !== album.toLowerCase());

    if (!result && hasDistinctAlt) {
      result = await searchCoverForCandidate(secArtist, secTitle, secAlbum);
    }

    if (result) {
      res.json({
        found: true,
        url: `/api/cover-proxy?url=${encodeURIComponent(result.directUrl)}`,
        directUrl: result.directUrl,
        source: result.source,
      });
      return;
    }

    res.json({ found: false, url: null, source: null });
  });

  // Strict allowlisted image proxy for safe caching & WebGL/Canvas texture loading
  app.get('/api/cover-proxy', async (req, res) => {
    const rawUrl = sanitizeQueryString(req.query.url, 512);
    if (!rawUrl) {
      res.status(400).send('Missing url');
      return;
    }

    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).send('Invalid url');
      return;
    }

    if (parsed.protocol !== 'https:' || !isAllowedCoverHost(parsed.hostname)) {
      res.status(403).send('Host not permitted');
      return;
    }

    try {
      const upstream = await fetch(parsed.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        signal: AbortSignal.timeout(7000),
      });
      if (!upstream.ok) {
        res.status(404).send('Cover not found');
        return;
      }
      // Verify final redirected URL is still on allowlisted host
      if (upstream.url) {
        const finalParsed = new URL(upstream.url);
        if (finalParsed.protocol !== 'https:' || !isAllowedCoverHost(finalParsed.hostname)) {
          res.status(403).send('Redirect host not permitted');
          return;
        }
      }
      const contentType = upstream.headers.get('content-type') || 'image/jpeg';
      if (!contentType.startsWith('image/')) {
        res.status(415).send('Unsupported content type');
        return;
      }
      const buf = Buffer.from(await upstream.arrayBuffer());
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).send('Cover fetch failed');
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Djukebox server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
