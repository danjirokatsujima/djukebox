import { Loader2, Minus, Plus, RefreshCw, Search } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Track } from '../types/music';

interface LyricsPanelProps {
  track: Track | null;
  currentTime: number;
  loading: boolean;
  onSeek: (timeSec: number) => void;
  onSearchLyrics: (trackId: string, artist: string, title: string, album: string) => void;
  onAdjustOffset: (trackId: string, offsetSeconds: number) => void;
}

function formatOffset(sec: number): string {
  if (Math.abs(sec) < 0.05) return '0.0s';
  return `${sec > 0 ? '+' : ''}${sec.toFixed(1)}s`;
}

export function LyricsPanel({
  track,
  currentTime,
  loading,
  onSeek,
  onSearchLyrics,
  onAdjustOffset,
}: LyricsPanelProps) {
  const [showSearch, setShowSearch] = useState(false);
  const [queryArtist, setQueryArtist] = useState('');
  const [queryTitle, setQueryTitle] = useState('');
  const activeLineRef = useRef<HTMLButtonElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (track) {
      setQueryArtist(track.artist === 'Unknown Artist' ? '' : track.artist);
      setQueryTitle(track.title);
    }
  }, [track?.id]);

  const lyrics = track?.lyrics;
  const offset = lyrics?.offsetSeconds || 0;
  const effectiveTime = currentTime + offset;

  const activeIndex = useMemo(() => {
    if (!lyrics?.synced || lyrics.synced.length === 0) return -1;
    let idx = -1;
    for (let i = 0; i < lyrics.synced.length; i++) {
      if (lyrics.synced[i].time <= effectiveTime + 0.12) {
        idx = i;
      } else {
        break;
      }
    }
    return idx;
  }, [lyrics?.synced, effectiveTime]);

  useEffect(() => {
    if (activeLineRef.current && containerRef.current) {
      activeLineRef.current.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
    }
  }, [activeIndex]);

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
    <div className="h-full flex flex-col min-h-0">
      {/* Header controls */}
      <div className="flex items-center justify-between gap-2 pb-3 border-b border-neutral-200 dark:border-white/10 shrink-0">
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-neutral-900 dark:text-neutral-100 truncate">
            Lyrics
          </h3>
          <div className="flex items-center gap-1.5 text-xs text-neutral-500 dark:text-neutral-400 truncate">
            <span>{lyrics?.synced?.length ? 'Synced' : lyrics?.plain ? 'Plain text' : 'Lookup'}</span>
            {lyrics?.source && (
              <>
                <span aria-hidden="true">·</span>
                <span>{lyrics.source}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {lyrics?.synced && lyrics.synced.length > 0 && (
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
            onClick={() => onSearchLyrics(track.id, queryArtist, queryTitle, track.album)}
            title="Refresh lyrics from internet"
            className="p-1.5 rounded-md border border-neutral-200 dark:border-white/10 text-neutral-600 dark:text-neutral-300 hover:text-neutral-900 dark:hover:text-white transition-colors"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          </button>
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
      <div ref={containerRef} className="flex-1 overflow-y-auto thin-scroll py-4 pr-1">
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
        ) : lyrics?.synced && lyrics.synced.length > 0 ? (
          <div className="space-y-1.5">
            {lyrics.synced.map((line, idx) => {
              const isActive = idx === activeIndex;
              const isPast = idx < activeIndex;
              return (
                <button
                  key={`${line.time}-${idx}`}
                  ref={isActive ? activeLineRef : undefined}
                  type="button"
                  onClick={() => onSeek(Math.max(0, line.time - offset))}
                  className={`w-full text-left px-2.5 py-1.5 rounded-md transition-all duration-150 block ${
                    isActive
                      ? 'text-neutral-950 dark:text-white font-semibold text-base bg-neutral-200/70 dark:bg-white/10'
                      : isPast
                        ? 'text-neutral-400 dark:text-neutral-500 text-sm hover:text-neutral-700 dark:hover:text-neutral-300'
                        : 'text-neutral-600 dark:text-neutral-400 text-sm hover:text-neutral-900 dark:hover:text-neutral-200'
                  }`}
                >
                  {line.text || '···'}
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
