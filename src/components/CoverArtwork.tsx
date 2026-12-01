import { Disc3 } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { CoverSource } from '../types/music';

const PLACEHOLDER_LOGO_SRC = '/assets/aistudio/djukebox-logo_1e54655b.png';

interface CoverArtworkProps {
  coverUrl: string | null;
  title: string;
  artist?: string;
  sizeClass?: string;
  roundedClass?: string;
  spinning?: boolean;
  coverSource?: CoverSource;
}

export function CoverArtwork({
  coverUrl,
  title,
  artist,
  sizeClass = 'w-12 h-12',
  roundedClass = 'rounded-lg',
  spinning = false,
}: CoverArtworkProps) {
  const [failed, setFailed] = useState(false);
  const [placeholderFailed, setPlaceholderFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [coverUrl]);

  const showPlaceholder = !coverUrl || failed;

  if (showPlaceholder && placeholderFailed) {
    return (
      <div
        className={`${sizeClass} ${roundedClass} shrink-0 flex items-center justify-center bg-neutral-200/80 dark:bg-neutral-800/90 border border-neutral-300/60 dark:border-neutral-700/60 text-neutral-500 dark:text-neutral-400 select-none overflow-hidden`}
        aria-label={`${title} artwork placeholder`}
      >
        <Disc3
          className={`w-1/2 h-1/2 opacity-60 ${spinning ? 'animate-spin' : ''}`}
          style={spinning ? { animationDuration: '8s' } : undefined}
        />
      </div>
    );
  }

  return (
    <div
      className={`${sizeClass} ${roundedClass} shrink-0 overflow-hidden bg-[#F7F4EE] dark:bg-neutral-900 border border-neutral-300/60 dark:border-white/10`}
    >
      <img
        src={showPlaceholder ? PLACEHOLDER_LOGO_SRC : coverUrl!}
        alt={
          showPlaceholder
            ? `${title} artwork placeholder`
            : `${title}${artist ? ` by ${artist}` : ''} cover art`
        }
        referrerPolicy="no-referrer"
        onError={() => {
          if (showPlaceholder) {
            setPlaceholderFailed(true);
          } else {
            setFailed(true);
          }
        }}
        className={`w-full h-full object-cover ${spinning ? 'animate-spin' : ''}`}
        style={spinning ? { animationDuration: '12s' } : undefined}
      />
    </div>
  );
}
