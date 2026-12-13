import { Loader2, Maximize2, Minimize2, Minus, Plus, RefreshCw, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type CSSProperties } from 'react';
import { audioEngine } from '../audio/AudioEngine';
import type { SyncedLyricLine, Track } from '../types/music';

interface LyricsPanelProps {
  track: Track | null;
  currentTime: number;
  duration?: number;
  isPlaying?: boolean;
  loading: boolean;
  isMaximized?: boolean;
  onToggleMaximize?: () => void;
  onSeek: (timeSec: number) => void;
  onSearchLyrics: (trackId: string, artist: string, title: string, album: string) => void;
  onAdjustOffset: (trackId: string, offsetSeconds: number) => void;
}

interface KaraokeToken {
  text: string;
  isSpace: boolean;
  ws: number;
  wl: number;
}

interface ComputedLyricEntry extends SyncedLyricLine {
  sweepDuration?: number;
  isSectionHeader?: boolean;
}

const LRC_META_LINE_RE = /^\s*\[(?:ar|ti|al|au|by|length|offset|re|ve|id):[^\]]*\]\s*$/i;
const SECTION_HEADER_RE =
  /^[\[(]\s*(?:verse|chorus|pre-?chorus|post-?chorus|bridge|intro|outro|hook|refrain|instrumental|solo|interlude|break|spoken|ad-?lib|tag|coda|fade\s*out)(?:[\s:#\-\d/a-zA-Z]*)\s*[\])]$/i;

function buildProceduralPlainLines(
  plainText: string,
  trackDuration: number,
): ComputedLyricEntry[] {
  const rawLines = plainText.split(/\r?\n/);
  const parsedRows: Array<{
    text: string;
    trailingBlanks: number;
    isSectionHeader: boolean;
  }> = [];

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) {
      if (parsedRows.length > 0) {
        parsedRows[parsedRows.length - 1].trailingBlanks += 1;
      }
      continue;
    }
    if (LRC_META_LINE_RE.test(trimmed)) continue;

    parsedRows.push({
      text: trimmed,
      trailingBlanks: 0,
      isSectionHeader: SECTION_HEADER_RE.test(trimmed),
    });
  }

  if (parsedRows.length === 0) return [];

  const effectiveDuration =
    trackDuration > 0 && Number.isFinite(trackDuration)
      ? trackDuration
      : Math.max(45, parsedRows.length * 3.5);

  const introSec =
    effectiveDuration < 16
      ? effectiveDuration * 0.05
      : Math.min(11, Math.max(1.2, effectiveDuration * 0.055));
  const outroSec =
    effectiveDuration < 16
      ? effectiveDuration * 0.05
      : Math.min(13, Math.max(1.5, effectiveDuration * 0.06));
  const vocalSpan = Math.max(3, effectiveDuration - introSec - outroSec);

  const weighted = parsedRows.map((row, idx) => {
    const isLast = idx === parsedRows.length - 1;
    if (row.isSectionHeader) {
      return {
        ...row,
        singWeight: 1.4,
        gapWeight: 0,
      };
    }
    const coreLen = row.text.replace(/\s+/g, '').length;
    const punctPause =
      (row.text.match(/[,;:\-—]/g)?.length || 0) * 1.3 +
      (row.text.match(/[.!?]/g)?.length || 0) * 2.0;
    const singWeight = 5.0 + coreLen * 0.65 + punctPause;
    const gapWeight = isLast ? 0 : Math.min(2, row.trailingBlanks) * 4.2;
    return {
      ...row,
      singWeight,
      gapWeight,
    };
  });

  const totalWeight = weighted.reduce((acc, r) => acc + r.singWeight + r.gapWeight, 0) || 1;
  let cursor = 0;

  return weighted.map((row) => {
    const startTime = introSec + (cursor / totalWeight) * vocalSpan;
    const sweepDuration = Math.max(0.4, (row.singWeight / totalWeight) * vocalSpan);
    cursor += row.singWeight + row.gapWeight;
    return {
      time: startTime,
      text: row.text,
      sweepDuration,
      isSectionHeader: row.isSectionHeader,
    };
  });
}

function formatOffset(sec: number): string {
  if (Math.abs(sec) < 0.05) return '0.0s';
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`;
}

function findActiveLineIndex(lines: ComputedLyricEntry[], effectiveTime: number): number {
  let idx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (lines[i].time <= effectiveTime + 0.08) {
      idx = i;
    } else {
      break;
    }
  }
  return idx;
}

function getLineSweepDuration(
  lines: ComputedLyricEntry[],
  index: number,
  trackDuration: number,
): number {
  const line = lines[index];
  if (!line) return 4;
  if (typeof line.sweepDuration === 'number' && line.sweepDuration > 0) {
    return line.sweepDuration;
  }
  const nextLine = lines[index + 1];

  if (line.words && line.words.length > 0) {
    const fallbackEnd = line.words[line.words.length - 1].time + 1.1;
    const rawEnd = nextLine ? nextLine.time : fallbackEnd;
    return Math.max(0.25, rawEnd - line.time);
  }

  if (nextLine) {
    const gap = Math.max(0.25, nextLine.time - line.time);
    if (gap > 10) {
      const charCount = (line.text || '').length;
      return Math.min(gap, Math.max(3.0, Math.min(8.5, charCount * 0.12 + 1.0)));
    }
    return Math.max(0.25, gap - 0.06);
  }

  const remaining = trackDuration > line.time ? trackDuration - line.time : 4.5;
  return Math.max(0.5, Math.min(remaining, 7.5));
}

function computeLineProgress(
  lines: ComputedLyricEntry[],
  index: number,
  effectiveTime: number,
  trackDuration: number,
): number {
  if (index < 0 || index >= lines.length) return 0;
  const line = lines[index];
  const sweepDur = getLineSweepDuration(lines, index, trackDuration);
  const raw = (effectiveTime - line.time) / sweepDur;
  return Math.max(0, Math.min(1, raw));
}

function buildKaraokeTokens(
  line: ComputedLyricEntry,
  sweepDuration: number,
): KaraokeToken[] {
  if (line.words && line.words.length > 0) {
    const tokens: KaraokeToken[] = [];
    const totalSpan = Math.max(0.25, sweepDuration);
    for (let i = 0; i < line.words.length; i++) {
      const w = line.words[i];
      const nextTime =
        i + 1 < line.words.length ? line.words[i + 1].time : line.time + totalSpan;
      const ws = Math.max(0, Math.min(1, (w.time - line.time) / totalSpan));
      const we = Math.max(ws + 0.01, Math.min(1, (nextTime - line.time) / totalSpan));
      if (i > 0) {
        tokens.push({ text: ' ', isSpace: true, ws, wl: 0 });
      }
      tokens.push({ text: w.text, isSpace: false, ws, wl: Math.max(0.01, we - ws) });
    }
    return tokens;
  }

  const rawText = line.text || '';
  if (!rawText.trim()) return [];

  const parts = rawText.split(/(\s+)/);
  const weights = parts.map((part) => {
    if (/^\s+$/.test(part)) return 0.35;
    const core = part.replace(/[^a-zA-Z0-9\u00C0-\u024F\u3040-\u9FFF]/g, '');
    let w = Math.max(1, core.length || part.length);
    if (/[,;:]$/.test(part)) w += 0.7;
    else if (/[.!?]$/.test(part)) w += 1.2;
    return w;
  });

  const totalWeight = weights.reduce((acc, w) => acc + w, 0) || 1;
  let cursor = 0;
  return parts.map((part, idx) => {
    const isSpace = /^\s+$/.test(part);
    const span = weights[idx] / totalWeight;
    const token: KaraokeToken = {
      text: part,
      isSpace,
      ws: cursor,
      wl: Math.max(0.01, span),
    };
    cursor += span;
    return token;
  });
}

export function LyricsPanel({
  track,
  currentTime,
  duration = 0,
  isPlaying = false,
  loading,
  isMaximized = false,
  onToggleMaximize,
  onSeek,
  onSearchLyrics,
  onAdjustOffset,
}: LyricsPanelProps) {
  const [showSearch, setShowSearch] = useState(false);
  const [queryArtist, setQueryArtist] = useState('');
  const [queryTitle, setQueryTitle] = useState('');
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  const lyrics = track?.lyrics;
  const offset = lyrics?.offsetSeconds || 0;
  const effectiveTime = currentTime + offset;
  const resolvedDuration = duration > 0 ? duration : track?.duration || 0;

  const hasTrueSync = Boolean(lyrics?.synced && lyrics.synced.length > 0);

  const displayLines = useMemo<ComputedLyricEntry[]>(() => {
    if (lyrics?.synced && lyrics.synced.length > 0) {
      return lyrics.synced;
    }
    if (lyrics?.plain) {
      return buildProceduralPlainLines(lyrics.plain, resolvedDuration);
    }
    return [];
  }, [lyrics?.synced, lyrics?.plain, resolvedDuration]);

  const [activeIndex, setActiveIndex] = useState<number>(() =>
    displayLines.length > 0 ? findActiveLineIndex(displayLines, effectiveTime) : -1,
  );
  const activeIndexRef = useRef(activeIndex);
  activeIndexRef.current = activeIndex;

  const lastTrackIdRef = useRef<string | null>(null);

  useEffect(() => {
    if (!track) return;
    const preferredArtist =
      track.lyrics?.found && track.lyrics.resolvedArtist
        ? track.lyrics.resolvedArtist
        : track.artist === 'Unknown Artist'
          ? ''
          : track.artist;

    if (lastTrackIdRef.current !== track.id) {
      lastTrackIdRef.current = track.id;
      setQueryArtist(preferredArtist);
      setQueryTitle(track.title);
      return;
    }

    if (!showSearch) {
      setQueryArtist(preferredArtist);
      setQueryTitle(track.title);
    }
  }, [track?.id, track?.artist, track?.title, track?.lyrics?.found, track?.lyrics?.resolvedArtist, showSearch]);

  // Immediate sync on seek, offset change, track switch, or pause
  useEffect(() => {
    if (displayLines.length === 0) {
      if (activeIndexRef.current !== -1) setActiveIndex(-1);
      return;
    }
    const nextIdx = findActiveLineIndex(displayLines, effectiveTime);
    if (nextIdx !== activeIndexRef.current) {
      setActiveIndex(nextIdx);
    }
    if (activeLineRef.current && nextIdx >= 0) {
      const p = computeLineProgress(displayLines, nextIdx, effectiveTime, resolvedDuration);
      activeLineRef.current.style.setProperty('--kp', p.toFixed(4));
    }
  }, [displayLines, effectiveTime, resolvedDuration]);

  // High-FPS karaoke progress loop during playback
  useEffect(() => {
    if (!isPlaying || displayLines.length === 0) return;

    let rafId = 0;
    const tick = () => {
      const audio = audioEngine.getPlayerAudio();
      const liveBaseTime = audio && !audio.paused ? audio.currentTime : currentTime;
      const liveEffTime = liveBaseTime + offset;
      const idx = findActiveLineIndex(displayLines, liveEffTime);

      if (idx !== activeIndexRef.current) {
        activeIndexRef.current = idx;
        setActiveIndex(idx);
      }

      if (activeLineRef.current && idx >= 0) {
        const p = computeLineProgress(displayLines, idx, liveEffTime, resolvedDuration);
        activeLineRef.current.style.setProperty('--kp', p.toFixed(4));
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, displayLines, offset, resolvedDuration, currentTime]);

  // Apply initial progress immediately after activeIndex switches to a new row
  useEffect(() => {
    if (!activeLineRef.current || activeIndex < 0 || displayLines.length === 0) return;
    const audio = audioEngine.getPlayerAudio();
    const liveBaseTime = audio && !audio.paused ? audio.currentTime : currentTime;
    const p = computeLineProgress(displayLines, activeIndex, liveBaseTime + offset, resolvedDuration);
    activeLineRef.current.style.setProperty('--kp', p.toFixed(4));
  }, [activeIndex]);

  // Center active line strictly inside lyrics scroll container (without scrolling outer viewport)
  useEffect(() => {
    const container = containerRef.current;
    const activeEl = activeLineRef.current;
    if (!container || !activeEl) return;

    const targetTop =
      activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
  }, [activeIndex]);

  const activeLineTokens = useMemo(() => {
    if (activeIndex < 0 || activeIndex >= displayLines.length) return [];
    const sweepDur = getLineSweepDuration(displayLines, activeIndex, resolvedDuration);
    return buildKaraokeTokens(displayLines[activeIndex], sweepDur);
  }, [displayLines, activeIndex, resolvedDuration]);

  if (!track) {
    return (
      <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12 text-neutral-500 dark:text-neutral-400">
        <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">No track selected</p>
        <p className="text-xs mt-1 max-w-xs">
          Play any track from your library to load time-synced lyrics automatically.
        </p>
      </div>
    );
  }

  return (
    <div className={`h-full flex flex-col min-h-0 ${isMaximized ? 'max-w-3xl w-full mx-auto' : ''}`}>
      {/* Header controls */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-white/10 shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
            {isMaximized ? `Lyrics · ${track.title}` : 'Lyrics'}
          </h3>
          <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 truncate">
            {isMaximized && (
              <>
                <span className="truncate">{track.artist}</span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>
              {hasTrueSync
                ? 'Synced · Karaoke'
                : displayLines.length > 0
                  ? 'Auto-timed · Karaoke'
                  : 'Lookup'}
            </span>
            {lyrics?.source && (
              <>
                <span aria-hidden="true">·</span>
                <span>{lyrics.source}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {displayLines.length > 0 && (
            <div className="flex items-center border border-neutral-200 dark:border-white/10 rounded-md bg-neutral-100 dark:bg-white/5">
              <button
                type="button"
                onClick={() => onAdjustOffset(track.id, Number((offset - 0.5).toFixed(1)))}
                title="Delay lyrics (-0.5s)"
                className="p-1.5 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
              >
                <Minus className="w-3 h-3" />
              </button>
              <span className="px-1.5 text-[11px] font-mono tabular-nums text-neutral-600 dark:text-neutral-300">
                {formatOffset(offset)}
              </span>
              <button
                type="button"
                onClick={() => onAdjustOffset(track.id, Number((offset + 0.5).toFixed(1)))}
                title="Advance lyrics (+0.5s)"
                className="p-1.5 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
              >
                <Plus className="w-3 h-3" />
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => setShowSearch((s) => !s)}
            title="Refine lyrics search"
            className={`p-1.5 rounded-md border transition-colors ${
              showSearch
                ? 'border-[#E05A2B] text-[#E05A2B] bg-[#E05A2B]/10'
                : 'border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white'
            }`}
          >
            <Search className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => {
              const trimmedArtist = queryArtist.trim();
              const sameArtist = trimmedArtist.toLowerCase() === track.artist.trim().toLowerCase();
              const searchAlbum = sameArtist ? track.album : track.lyrics?.resolvedAlbum || '';
              onSearchLyrics(
                track.id,
                trimmedArtist,
                queryTitle.trim() || track.title,
                searchAlbum,
              );
            }}
            title="Refresh lyrics from internet"
            className="p-1.5 rounded-md border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>

          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              title={isMaximized ? 'Restore grid layout (Esc)' : 'Maximize Lyrics'}
              aria-label={isMaximized ? 'Restore grid layout' : 'Maximize Lyrics'}
              className="p-1.5 rounded-md border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:border-[#E05A2B] hover:text-[#E05A2B] transition-colors"
            >
              {isMaximized ? (
                <Minimize2 className="w-3.5 h-3.5" />
              ) : (
                <Maximize2 className="w-3.5 h-3.5" />
              )}
            </button>
          )}
        </div>
      </div>

      {/* Optional manual search override */}
      {showSearch && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            onSearchLyrics(track.id, queryArtist.trim(), queryTitle.trim(), '');
            setShowSearch(false);
          }}
          className="mt-3 p-3 rounded-lg bg-neutral-100 dark:bg-white/5 border border-neutral-200 dark:border-white/10 space-y-2 shrink-0"
        >
          <div className="grid grid-cols-2 gap-2">
            <input
              type="text"
              value={queryArtist}
              onChange={(e) => setQueryArtist(e.target.value)}
              placeholder="Artist"
              className="px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-white/10 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#E05A2B]"
            />
            <input
              type="text"
              value={queryTitle}
              onChange={(e) => setQueryTitle(e.target.value)}
              placeholder="Track title"
              className="px-2.5 py-1.5 text-xs rounded-md bg-white dark:bg-neutral-900 border border-neutral-300 dark:border-white/10 text-neutral-900 dark:text-neutral-100 focus:outline-none focus:border-[#E05A2B]"
            />
          </div>
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setShowSearch(false)}
              className="px-2.5 py-1 text-xs text-neutral-500 hover:text-neutral-800 dark:hover:text-neutral-200"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="px-3 py-1 text-xs font-medium rounded-md bg-[#E05A2B] text-white hover:bg-[#c94d22] transition-colors"
            >
              Search Lyrics
            </button>
          </div>
        </form>
      )}

      {/* Lyrics scroll area */}
      <div
        ref={containerRef}
        className={`relative flex-1 overflow-y-auto thin-scroll pr-1 ${
          isMaximized ? 'py-6 pb-20' : 'py-4'
        }`}
      >
        {loading ? (
          <div className="h-full flex flex-col items-center justify-center gap-2 text-neutral-500 dark:text-neutral-400">
            <Loader2 className="w-5 h-5 animate-spin text-[#E05A2B]" />
            <span className="text-xs">Searching open lyrics sources...</span>
          </div>
        ) : lyrics?.instrumental ? (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">Instrumental Track</p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1">
              No vocal lyrics reported for this recording.
            </p>
          </div>
        ) : displayLines.length > 0 ? (
          <div className={isMaximized ? 'space-y-2.5' : 'space-y-1.5'}>
            {displayLines.map((line, idx) => {
              const isActive = idx === activeIndex;
              const isPast = idx < activeIndex;
              return (
                <button
                  key={`${line.time.toFixed(2)}-${idx}`}
                  ref={isActive ? activeLineRef : undefined}
                  type="button"
                  onClick={() => onSeek(Math.max(0, line.time - offset))}
                  style={
                    isActive
                      ? ({
                          '--kp': computeLineProgress(
                            displayLines,
                            idx,
                            effectiveTime,
                            resolvedDuration,
                          ).toFixed(4),
                        } as CSSProperties)
                      : undefined
                  }
                  className={`relative w-full text-left rounded-md transition-all duration-150 block overflow-hidden ${
                    isMaximized ? 'px-4 py-3' : 'px-2.5 py-2'
                  } ${
                    isActive
                      ? `karaoke-row font-semibold bg-neutral-200/75 dark:bg-white/[0.08] ${
                          isMaximized ? 'text-xl sm:text-2xl' : 'text-base'
                        }`
                      : line.isSectionHeader
                        ? 'text-xs font-semibold tracking-wide uppercase text-neutral-400/90 dark:text-neutral-500 pt-3'
                        : isPast
                          ? `text-neutral-400 dark:text-neutral-500 hover:text-neutral-700 dark:hover:text-neutral-300 ${
                              isMaximized ? 'text-base sm:text-lg' : 'text-sm'
                            }`
                          : `text-neutral-600 dark:text-neutral-400 hover:text-neutral-900 dark:hover:text-neutral-200 ${
                              isMaximized ? 'text-base sm:text-lg' : 'text-sm'
                            }`
                  }`}
                >
                  {isActive ? (
                    <>
                      <span className="relative z-10 block leading-snug">
                        {activeLineTokens.length > 0 ? (
                          activeLineTokens.map((tok, tIdx) =>
                            tok.isSpace ? (
                              <span key={tIdx}>{tok.text}</span>
                            ) : (
                              <span
                                key={tIdx}
                                className="karaoke-word inline"
                                style={
                                  {
                                    '--ws': tok.ws.toFixed(4),
                                    '--wl': tok.wl.toFixed(4),
                                  } as CSSProperties
                                }
                              >
                                {tok.text}
                              </span>
                            ),
                          )
                        ) : (
                          <span
                            className="karaoke-word inline"
                            style={{ '--ws': '0', '--wl': '1' } as CSSProperties}
                          >
                            ···
                          </span>
                        )}
                      </span>
                      <span
                        aria-hidden="true"
                        className="karaoke-progress-bar absolute bottom-0 left-0 right-0 h-[2px] bg-[#E05A2B]/80 dark:bg-[#FF7A45]/85"
                      />
                    </>
                  ) : (
                    line.text || '···'
                  )}
                </button>
              );
            })}
          </div>
        ) : lyrics?.plain ? (
          <div className="whitespace-pre-line text-sm leading-relaxed text-neutral-700 dark:text-neutral-300 px-1">
            {lyrics.plain}
          </div>
        ) : (
          <div className="h-full flex flex-col items-center justify-center text-center px-4">
            <p className="text-sm font-medium text-neutral-700 dark:text-neutral-300">No lyrics found</p>
            <p className="text-xs text-neutral-500 dark:text-neutral-400 mt-1 max-w-xs">
              Try adjusting the artist or track title with the search button above.
            </p>
          </div>
        )}
      </div>
    </div>
  );
}
