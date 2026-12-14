export interface ApiRequest {
  method?: string;
  url?: string;
  query?: Record<string, unknown>;
}

export interface ApiResponse {
  statusCode?: number;
  status?: (code: number) => ApiResponse;
  setHeader: (name: string, value: string) => unknown;
  json?: (body: unknown) => unknown;
  send?: (body: unknown) => unknown;
  end: (chunk?: unknown) => unknown;
}

const USER_AGENT = 'DjukeboxApp/1.0 (https://djukebox.app)';
const REQUEST_BUDGET_MS = 8200;
const MAX_PROXY_IMAGE_BYTES = 4 * 1024 * 1024; // Keep safely below Vercel 4.5 MB function payload limit
const MAX_PROXY_REDIRECTS = 5;

const PLACEHOLDER_META_RE =
  /^(unknown(\s+(artist|album|track))?|various\s+artists?|v\.?a\.?|n\/a|none|untitled(\s+track)?|null|track\s*\d*|\d+)$/i;
const PENALTY_VERSION_RE =
  /\b(karaoke|tribute|cover\s+version|originally\s+performed|made\s+famous|8-?bit|lullaby|ringtone|piano\s+cover)\b/i;

function getQueryParam(req: ApiRequest, key: string): string {
  const fromQuery = req.query?.[key];
  if (typeof fromQuery === 'string') return fromQuery;
  if (Array.isArray(fromQuery) && typeof fromQuery[0] === 'string') return fromQuery[0];

  if (req.url) {
    try {
      const parsed = new URL(req.url, 'http://localhost');
      return parsed.searchParams.get(key) || '';
    } catch {
      return '';
    }
  }
  return '';
}

function sendJson(res: ApiResponse, statusCode: number, body: unknown, cacheControl?: string): void {
  if (cacheControl) {
    res.setHeader('Cache-Control', cacheControl);
  }
  if (typeof res.status === 'function' && typeof res.json === 'function') {
    res.status(statusCode);
    res.json(body);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.end(JSON.stringify(body));
}

function sendText(res: ApiResponse, statusCode: number, text: string): void {
  if (typeof res.status === 'function' && typeof res.send === 'function') {
    res.status(statusCode);
    res.send(text);
    return;
  }
  res.statusCode = statusCode;
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.end(text);
}

function sendBinary(
  res: ApiResponse,
  statusCode: number,
  contentType: string,
  buf: Buffer,
  cacheControl: string,
): void {
  res.setHeader('Content-Type', contentType);
  res.setHeader('Cache-Control', cacheControl);
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (typeof res.status === 'function') {
    res.status(statusCode);
  } else {
    res.statusCode = statusCode;
  }
  res.end(buf);
}

function ensureGetOrHead(req: ApiRequest, res: ApiResponse): boolean {
  const method = (req.method || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    if (typeof res.status === 'function') {
      res.status(204);
    } else {
      res.statusCode = 204;
    }
    res.end();
    return false;
  }
  if (method !== 'GET' && method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD, OPTIONS');
    sendJson(res, 405, { error: 'Method not allowed' });
    return false;
  }
  return true;
}

function sanitizeQueryString(val: unknown, maxLen = 160): string {
  if (typeof val !== 'string') return '';
  return val.trim().slice(0, maxLen).replace(/[\u0000-\u001F\u007F]/g, '');
}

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
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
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

function isAllowedCoverUrl(parsed: URL): boolean {
  if (parsed.protocol !== 'https:') return false;
  if (parsed.username || parsed.password) return false;
  if (parsed.port && parsed.port !== '443') return false;

  const lower = parsed.hostname.toLowerCase();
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

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  if (timeoutMs < 400) return null;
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

export async function handleHealth(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensureGetOrHead(req, res)) return;
  sendJson(res, 200, { ok: true });
}

export async function handleLyrics(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensureGetOrHead(req, res)) return;

  const deadline = Date.now() + REQUEST_BUDGET_MS;
  const remainingMs = () => Math.max(0, deadline - Date.now());

  const artist = cleanMediaText(sanitizeQueryString(getQueryParam(req, 'artist')));
  const title = cleanMediaText(sanitizeQueryString(getQueryParam(req, 'title')));
  const album = cleanMediaText(sanitizeQueryString(getQueryParam(req, 'album')));
  const rawDuration = Number(getQueryParam(req, 'duration'));
  const duration =
    Number.isFinite(rawDuration) && rawDuration > 0 && rawDuration < 36000 ? Math.round(rawDuration) : 0;

  if (!title && !artist) {
    sendJson(res, 400, { found: false, error: 'Missing track title or artist' });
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
      Math.min(3800, remainingMs()),
    );
    if (exact && (exact.syncedLyrics || exact.plainLyrics)) {
      sendJson(
        res,
        200,
        {
          found: true,
          syncedLyrics: exact.syncedLyrics || null,
          plainLyrics: exact.plainLyrics || null,
          instrumental: Boolean(exact.instrumental),
          source: 'LRCLIB',
          trackName: exact.trackName || title,
          artistName: exact.artistName || artist,
          albumName: exact.albumName || album || null,
        },
        'public, s-maxage=3600, stale-while-revalidate=86400',
      );
      return;
    }
  }

  // 2. Run LRCLIB search fallback & lyrics.ovh fallback in parallel to stay well within serverless limits
  const searchQuery = [artist, title].filter(Boolean).join(' ');
  const budget = remainingMs();

  const lrclibSearchPromise =
    searchQuery && budget > 500
      ? fetchJsonWithTimeout<LrclibRecord[]>(
          `https://lrclib.net/api/search?${new URLSearchParams({ q: searchQuery }).toString()}`,
          Math.min(3800, budget),
        )
      : Promise.resolve(null);

  const ovhPromise =
    artist && title && budget > 500
      ? fetchJsonWithTimeout<{ lyrics?: string }>(
          `https://api.lyrics.ovh/v1/${encodeURIComponent(artist)}/${encodeURIComponent(title)}`,
          Math.min(3800, budget),
        )
      : Promise.resolve(null);

  const [results, ovh] = await Promise.all([lrclibSearchPromise, ovhPromise]);

  if (Array.isArray(results) && results.length > 0) {
    const withLyrics = results.filter((r) => r.syncedLyrics || r.plainLyrics);
    if (withLyrics.length > 0) {
      let best: LrclibRecord | null = null;
      let bestScore = -Infinity;

      for (const r of withLyrics) {
        const aScore = artist ? tokenOverlapScore(r.artistName || '', artist) : 0;
        const tScore = title ? tokenOverlapScore(r.trackName || '', title) : 0;

        // Reject clearly wrong artist or title when supplied
        if (artist && aScore < 0.34) continue;
        if (title && tScore < 0.3) continue;

        let score = 0;
        if (artist) {
          score += aScore * 2.5;
        }
        if (title) {
          score += tScore * 2.0;
        }
        if (album && r.albumName) {
          score += tokenOverlapScore(r.albumName, album) * 0.8;
        }
        if (duration > 0 && r.duration) {
          const diff = Math.abs(r.duration - duration);
          if (diff <= 4) score += 1.1;
          else if (diff <= 12) score += 0.65;
          else if (diff <= 25) score += 0.15;
          else score -= 0.7;
        }
        if (r.syncedLyrics) score += 0.45;

        if (score > bestScore) {
          bestScore = score;
          best = r;
        }
      }

      if (best) {
        sendJson(
          res,
          200,
          {
            found: true,
            syncedLyrics: best.syncedLyrics || null,
            plainLyrics: best.plainLyrics || null,
            instrumental: Boolean(best.instrumental),
            source: 'LRCLIB',
            trackName: best.trackName || title,
            artistName: best.artistName || artist,
            albumName: best.albumName || null,
          },
          'public, s-maxage=3600, stale-while-revalidate=86400',
        );
        return;
      }
    }
  }

  if (ovh && typeof ovh.lyrics === 'string' && ovh.lyrics.trim().length > 0) {
    sendJson(
      res,
      200,
      {
        found: true,
        syncedLyrics: null,
        plainLyrics: ovh.lyrics.trim(),
        instrumental: false,
        source: 'Lyrics.ovh',
        trackName: title,
        artistName: artist,
      },
      'public, s-maxage=3600, stale-while-revalidate=86400',
    );
    return;
  }

  sendJson(res, 200, {
    found: false,
    syncedLyrics: null,
    plainLyrics: null,
    instrumental: false,
    source: null,
  });
}

export async function handleCoverArt(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensureGetOrHead(req, res)) return;

  const deadline = Date.now() + REQUEST_BUDGET_MS;
  const remainingMs = () => Math.max(0, deadline - Date.now());

  const rawArtist = sanitizeQueryString(getQueryParam(req, 'artist'));
  const rawTitle = sanitizeQueryString(getQueryParam(req, 'title'));
  const rawAlbum = sanitizeQueryString(getQueryParam(req, 'album'));
  const rawAltArtist = sanitizeQueryString(getQueryParam(req, 'altArtist'));
  const rawAltTitle = sanitizeQueryString(getQueryParam(req, 'altTitle'));
  const rawAltAlbum = sanitizeQueryString(getQueryParam(req, 'altAlbum'));
  const forceFresh = getQueryParam(req, 'fresh') === '1';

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
    sendJson(res, 400, { found: false, error: 'Missing search terms' });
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
  ): Promise<{
    directUrl: string;
    source: string;
    artistName?: string;
    trackName?: string;
    albumName?: string;
  } | null> => {
    if ((!cArtist && !cTitle && !cAlbum) || remainingMs() < 600) return null;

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
      const timeout = Math.min(3000, remainingMs());
      if (!term || timeout < 500) return null;
      const params = new URLSearchParams({
        term,
        media: 'music',
        entity,
        limit: '10',
      });
      const data = await fetchJsonWithTimeout<{ results?: ItunesItem[] }>(
        `https://itunes.apple.com/search?${params.toString()}`,
        timeout,
      );
      if (!data?.results || data.results.length === 0) return null;

      let bestItem: ItunesItem | null = null;
      let bestScore = 0.45;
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
    if (!matchedItunes && cAlbum && cAlbum.toLowerCase() !== cTitle.toLowerCase()) {
      matchedItunes = await queryItunes(cAlbum, 'album');
    }

    if (matchedItunes?.artworkUrl100) {
      const hiRes = matchedItunes.artworkUrl100
        .replace(/^http:\/\//i, 'https://')
        .replace(/100x100bb/i, '600x600bb');
      return {
        directUrl: hiRes,
        source: 'iTunes',
        artistName: matchedItunes.artistName || undefined,
        trackName: matchedItunes.trackName || undefined,
        albumName: matchedItunes.collectionName || undefined,
      };
    }

    if (remainingMs() < 900) return null;

    // 2. MusicBrainz + Cover Art Archive fallback
    const releaseIds: string[] = [];
    const releaseGroupIds: string[] = [];
    const mbMetaByCaaUrl = new Map<
      string,
      { artistName?: string; trackName?: string; albumName?: string }
    >();

    const extractMbArtist = (
      credits?: Array<{ name?: string; artist?: { name?: string } }>,
    ): string | undefined => {
      if (!Array.isArray(credits) || credits.length === 0) return undefined;
      const first = credits[0];
      return first?.name || first?.artist?.name || undefined;
    };

    if (cAlbum) {
      const mbParts = [`release:"${cAlbum.replace(/"/g, '')}"`];
      if (cArtist) mbParts.push(`artist:"${cArtist.replace(/"/g, '')}"`);
      const mbParams = new URLSearchParams({
        query: mbParts.join(' AND '),
        fmt: 'json',
        limit: '4',
      });
      const mbRel = await fetchJsonWithTimeout<{
        releases?: Array<{
          id?: string;
          title?: string;
          'artist-credit'?: Array<{ name?: string; artist?: { name?: string } }>;
          'release-group'?: { id?: string; title?: string };
        }>;
      }>(`https://musicbrainz.org/ws/2/release/?${mbParams.toString()}`, Math.min(3000, remainingMs()));

      for (const rel of mbRel?.releases || []) {
        const mbArtist = extractMbArtist(rel['artist-credit']);
        const mbAlbum = rel.title || rel['release-group']?.title || undefined;
        if (rel.id && /^[a-f0-9-]+$/i.test(rel.id)) {
          releaseIds.push(rel.id);
          mbMetaByCaaUrl.set(`https://coverartarchive.org/release/${rel.id}/front-500`, {
            artistName: mbArtist,
            albumName: mbAlbum,
          });
        }
        if (rel['release-group']?.id && /^[a-f0-9-]+$/i.test(rel['release-group'].id)) {
          releaseGroupIds.push(rel['release-group'].id);
          mbMetaByCaaUrl.set(
            `https://coverartarchive.org/release-group/${rel['release-group'].id}/front-500`,
            {
              artistName: mbArtist,
              albumName: mbAlbum,
            },
          );
        }
      }
    }

    if (releaseIds.length === 0 && cTitle && remainingMs() >= 900) {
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
          'artist-credit'?: Array<{ name?: string; artist?: { name?: string } }>;
          releases?: Array<{
            id?: string;
            title?: string;
            'release-group'?: { id?: string; title?: string };
          }>;
        }>;
      }>(`https://musicbrainz.org/ws/2/recording/?${mbParams.toString()}`, Math.min(3000, remainingMs()));

      for (const rec of mbRec?.recordings || []) {
        const mbArtist = extractMbArtist(rec['artist-credit']);
        for (const rel of rec.releases || []) {
          const mbAlbum = rel.title || rel['release-group']?.title || undefined;
          if (rel.id && /^[a-f0-9-]+$/i.test(rel.id) && !releaseIds.includes(rel.id)) {
            releaseIds.push(rel.id);
            mbMetaByCaaUrl.set(`https://coverartarchive.org/release/${rel.id}/front-500`, {
              artistName: mbArtist,
              trackName: rec.title || undefined,
              albumName: mbAlbum,
            });
          }
          const rgId = rel['release-group']?.id;
          if (rgId && /^[a-f0-9-]+$/i.test(rgId) && !releaseGroupIds.includes(rgId)) {
            releaseGroupIds.push(rgId);
            mbMetaByCaaUrl.set(`https://coverartarchive.org/release-group/${rgId}/front-500`, {
              artistName: mbArtist,
              trackName: rec.title || undefined,
              albumName: mbAlbum,
            });
          }
          if (releaseIds.length >= 3) break;
        }
        if (releaseIds.length >= 3) break;
      }
    }

    const caaCandidates = [
      ...releaseIds.slice(0, 2).map((id) => `https://coverartarchive.org/release/${id}/front-500`),
      ...releaseGroupIds.slice(0, 2).map((id) => `https://coverartarchive.org/release-group/${id}/front-500`),
    ];

    if (caaCandidates.length > 0 && remainingMs() >= 700) {
      const caaTimeout = Math.min(2600, remainingMs());
      const checks = await Promise.all(
        caaCandidates.map(async (caaUrl) => {
          try {
            const check = await fetch(caaUrl, {
              method: 'HEAD',
              headers: { 'User-Agent': USER_AGENT },
              signal: AbortSignal.timeout(caaTimeout),
            });
            return check.ok ? caaUrl : null;
          } catch {
            return null;
          }
        }),
      );
      const firstOk = checks.find((u): u is string => Boolean(u));
      if (firstOk) {
        const mbMeta = mbMetaByCaaUrl.get(firstOk);
        return {
          directUrl: firstOk,
          source: 'Cover Art Archive',
          artistName: mbMeta?.artistName,
          trackName: mbMeta?.trackName,
          albumName: mbMeta?.albumName,
        };
      }
    }

    return null;
  };

  const hasDistinctAlt =
    (altArtist && altArtist.toLowerCase() !== artist.toLowerCase()) ||
    (altTitle && altTitle.toLowerCase() !== title.toLowerCase()) ||
    (altAlbum && altAlbum.toLowerCase() !== album.toLowerCase());

  let result = await searchCoverForCandidate(artist, title, album);

  // If primary metadata didn't match, try canonical metadata resolved from lyrics (when distinct)
  const secArtist = altArtist || artist;
  const secTitle = altTitle || title;
  const secAlbum = altAlbum || album;

  if (!result && hasDistinctAlt && remainingMs() >= 800) {
    result = await searchCoverForCandidate(secArtist, secTitle, secAlbum);
  }

  if (result) {
    const proxyParams = new URLSearchParams({ url: result.directUrl });
    if (forceFresh) proxyParams.set('fresh', '1');
    sendJson(
      res,
      200,
      {
        found: true,
        url: `/api/cover-proxy?${proxyParams.toString()}`,
        directUrl: result.directUrl,
        source: result.source,
        artistName: result.artistName || null,
        trackName: result.trackName || null,
        albumName: result.albumName || null,
      },
      forceFresh ? 'no-store' : 'public, s-maxage=3600, stale-while-revalidate=86400',
    );
    return;
  }

  sendJson(
    res,
    200,
    { found: false, url: null, source: null },
    forceFresh ? 'no-store' : undefined,
  );
}

export async function handleCoverProxy(req: ApiRequest, res: ApiResponse): Promise<void> {
  if (!ensureGetOrHead(req, res)) return;

  const rawUrl = sanitizeQueryString(getQueryParam(req, 'url'), 512);
  const forceFresh = getQueryParam(req, 'fresh') === '1';
  if (!rawUrl) {
    sendText(res, 400, 'Missing url');
    return;
  }

  let currentUrl: URL;
  try {
    currentUrl = new URL(rawUrl);
  } catch {
    sendText(res, 400, 'Invalid url');
    return;
  }

  if (!isAllowedCoverUrl(currentUrl)) {
    sendText(res, 403, 'Host not permitted');
    return;
  }

  try {
    let upstream: Response | null = null;
    for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
      const resp = await fetch(currentUrl.toString(), {
        headers: { 'User-Agent': USER_AGENT },
        redirect: 'manual',
        signal: AbortSignal.timeout(7000),
      });

      if (resp.status >= 300 && resp.status < 400) {
        const location = resp.headers.get('location');
        if (!location) {
          sendText(res, 502, 'Invalid redirect');
          return;
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          sendText(res, 400, 'Invalid redirect url');
          return;
        }
        if (!isAllowedCoverUrl(nextUrl)) {
          sendText(res, 403, 'Redirect host not permitted');
          return;
        }
        currentUrl = nextUrl;
        continue;
      }

      upstream = resp;
      break;
    }

    if (!upstream) {
      sendText(res, 502, 'Too many redirects');
      return;
    }

    if (!upstream.ok) {
      sendText(res, 404, 'Cover not found');
      return;
    }

    const rawContentType = upstream.headers.get('content-type') || 'image/jpeg';
    const mimeType = rawContentType.split(';')[0].trim().toLowerCase();
    if (!mimeType.startsWith('image/')) {
      sendText(res, 415, 'Unsupported content type');
      return;
    }

    const contentLength = Number(upstream.headers.get('content-length'));
    if (Number.isFinite(contentLength) && contentLength > MAX_PROXY_IMAGE_BYTES) {
      sendText(res, 413, 'Cover image too large');
      return;
    }

    const buf = Buffer.from(await upstream.arrayBuffer());
    if (buf.byteLength > MAX_PROXY_IMAGE_BYTES) {
      sendText(res, 413, 'Cover image too large');
      return;
    }

    sendBinary(
      res,
      200,
      mimeType,
      buf,
      forceFresh
        ? 'no-store'
        : 'public, s-maxage=86400, max-age=86400, stale-while-revalidate=604800',
    );
  } catch {
    sendText(res, 502, 'Cover fetch failed');
  }
}
