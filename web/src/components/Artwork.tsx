import { useMemo, useState } from 'react';
import { Music } from 'lucide-react';
import { imageUrl, type ImageRef } from '@tidepool/shared';
import { localCover } from '../lib/songsAhead';

interface Props {
  image: ImageRef | null | undefined;
  size: number;
  alt?: string;
  className?: string;
  round?: boolean;
  eager?: boolean;
  /** Name for the art morph between pages (set only on the element being opened). */
  vt?: string;
}

/** Artwork from our own image proxy, with a calm placeholder while it loads. */
export function Artwork({ image, size, alt = '', className = '', round = false, eager = false, vt }: Props) {
  // Remember which picture loaded or failed, so a new picture in the same spot starts fresh.
  const [loadedSrc, setLoaded] = useState<string | null>(null);
  const [failedSrc, setFailed] = useState<string | null>(null);
  // Saved with a song that's ready: shows without a signal. Looked up again when a picture won't load,
  // because the copy may have come in, or been cleared, since.
  const saved = useMemo(() => localCover(image), [image, failedSrc]);
  const src = saved && failedSrc !== saved ? saved : imageUrl(image, size);
  const loaded = !!src && loadedSrc === src;
  const failed = !!src && failedSrc === src;
  const src2x = src === saved ? null : imageUrl(image, Math.min(1280, size * 2));
  const shape = round ? 'rounded-full' : 'rounded-[var(--radius-art)]';
  return (
    <div className={`relative overflow-hidden bg-surface ${shape} ${className}`} style={vt ? { viewTransitionName: vt } : undefined}>
      {src && !failed ? (
        <img
          src={src}
          srcSet={src2x && src2x !== src ? `${src} 1x, ${src2x} 2x` : undefined}
          alt={alt}
          loading={eager ? 'eager' : 'lazy'}
          decoding="async"
          draggable={false}
          onLoad={() => setLoaded(src)}
          onError={() => setFailed(src)}
          className={`h-full w-full object-cover transition-opacity duration-300 ${loaded ? 'opacity-100' : 'opacity-0'}`}
        />
      ) : (
        <div className="flex h-full w-full items-center justify-center text-ink-3">
          <Music className="h-1/3 w-1/3" strokeWidth={1.6} />
        </div>
      )}
      {src && !failed && !loaded && <div className="skeleton absolute inset-0" />}
    </div>
  );
}
