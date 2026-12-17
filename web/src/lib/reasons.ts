import type { FindReason } from '@tidepool/shared';

export function reasonText(r: FindReason | null | undefined): string {
  if (!r) return '';
  switch (r.type) {
    case 'similar-artist':
      return `Because you like ${r.seed}`;
    case 'further-out':
      return `Further out from ${r.seed}`;
    case 'artist-radio':
      return `On ${r.seed} radio`;
    case 'radio':
      return `Sounds like “${r.seed}”`;
    case 'listenbrainz':
      return 'Picked from your ListenBrainz';
    case 'lastfm':
      return `Fans of ${r.seed} love this`;
    case 'loved':
      return `Because you loved ${r.seed}`;
    case 'new-release':
      return `New from ${r.seed}`;
    case 'trending':
      return 'Trending on Tidal';
  }
}
