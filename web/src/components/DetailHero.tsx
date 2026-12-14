import { useEffect, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { ChevronLeft } from 'lucide-react';
import { imageUrl, type ImageRef } from '@tidepool/shared';
import { Artwork } from './Artwork';
import { sampleImage, tame } from '../lib/color';

export function useArtTint(image: ImageRef | null | undefined, vibrant?: string | null): string {
  const [c, setC] = useState(() => tame(vibrant));
  useEffect(() => {
    if (vibrant) return setC(tame(vibrant));
    const src = imageUrl(image, 80);
    if (src) void sampleImage(src).then(setC);
  }, [image, vibrant]);
  return c;
}

/** Art-tinted page header shared by albums, playlists, mixes and artists. */
export function DetailHero({
  image,
  color,
  round = false,
  kicker,
  title,
  byline,
  meta,
  actions,
  corner,
  children,
}: {
  image: ImageRef | null | undefined;
  color?: string | null;
  round?: boolean;
  kicker?: ReactNode;
  title: string;
  byline?: ReactNode;
  meta?: ReactNode;
  actions?: ReactNode;
  /** Shown at the top right, across from Back (the album's Library / Full album switch). */
  corner?: ReactNode;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const tint = useArtTint(image, color);
  return (
    <div className="art-wash -mx-4 px-4 pt-2 pb-6 sm:-mx-8 sm:px-8 lg:-mt-8 lg:rounded-b-[2rem] lg:pt-8" style={{ ['--art' as string]: tint }}>
      <div className="mb-2 flex items-center justify-between gap-3">
        <button type="button" onClick={() => (window.history.length > 1 ? navigate(-1) : navigate('/'))} className="-ml-2 inline-flex h-10 items-center gap-1 rounded-full pr-3 pl-1 text-sm font-semibold text-ink-2 hover:text-ink">
          <ChevronLeft className="h-5 w-5" />
          Back
        </button>
        {corner}
      </div>
      <div className="flex flex-col items-center gap-6 text-center md:flex-row md:items-end md:text-left">
        <Artwork image={image} size={640} eager round={round} vt="hero-art" className={`aspect-square w-[min(72vw,17rem)] shrink-0 art-glow md:w-60 lg:w-64 ${round ? '' : 'rounded-[1.1rem]'}`} />
        <div className="min-w-0 flex-1">
          {kicker && <div className="mb-2 text-sm font-semibold text-ink-2">{kicker}</div>}
          <h1 className="text-[2rem] font-[780] leading-[1.04] sm:text-[2.75rem] lg:text-[3.25rem]">{title}</h1>
          {byline && <div className="mt-2 text-lg font-semibold text-ink">{byline}</div>}
          {meta && <div className="mt-1 text-ink-2">{meta}</div>}
          {actions && <div className="mt-5 flex flex-wrap items-center justify-center gap-3 md:justify-start">{actions}</div>}
          {children}
        </div>
      </div>
    </div>
  );
}
