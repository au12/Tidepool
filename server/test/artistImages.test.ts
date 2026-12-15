import { describe, expect, it } from 'vitest';
import { needsPicture, pickArtist } from '../src/services/artistImages.js';

describe('artist pictures', () => {
  it('trusts newer Navidrome about which artists have no picture', () => {
    expect(needsPicture({ id: '1', name: 'A', imageAbsent: true }, true)).toBe(true);
    expect(needsPicture({ id: '1', name: 'A', imageHash: 'abc' }, true)).toBe(false);
    // Still being worked out: wait for Navidrome.
    expect(needsPicture({ id: '1', name: 'A' }, true)).toBe(false);
    // Someone uploaded one by hand: never replace it.
    expect(needsPicture({ id: '1', name: 'A', imageAbsent: true, uploadedImage: 'x.jpg' }, true)).toBe(false);
    expect(needsPicture({ id: '1', name: 'A', imageAbsent: true, missing: true }, true)).toBe(false);
  });

  it('on older Navidrome, goes by the outside picture URL', () => {
    expect(needsPicture({ id: '1', name: 'A' }, false)).toBe(true);
    expect(needsPicture({ id: '1', name: 'A', largeImageUrl: 'https://cdn.example/a.jpg' }, false)).toBe(false);
    expect(needsPicture({ id: '1', name: 'A', largeImageUrl: 'https://lastfm.freetls.fastly.net/i/u/300x300/2a96cbd8b46e442fc41c2b86b821562f.png' }, false)).toBe(true);
  });

  it('only takes an exact name match', async () => {
    const none = async () => [];
    const found = [
      { id: '10', name: 'Phoebe Bridgers & Friends', picture: 'p1' },
      { id: '11', name: 'Phoebe Bridgers', picture: 'p2' },
    ];
    expect((await pickArtist('phoebe bridgers', found, [], none))?.id).toBe('11');
    expect(await pickArtist('Boygenius', found, [], none)).toBeNull();
    expect((await pickArtist('Beyonce', [{ id: '1', name: 'Beyoncé', picture: 'b' }], [], none))?.id).toBe('1');
  });

  it('picks the namesake whose albums are in the library', async () => {
    const found = [
      { id: '1', name: 'Nirvana', picture: 'grunge' },
      { id: '2', name: 'Nirvana', picture: 'sixties' },
    ];
    const albums = async (id: string) => (id === '1' ? ['Nevermind', 'In Utero'] : ['The Story of Simon Simopath']);
    expect((await pickArtist('Nirvana', found, ['The Story Of Simon Simopath'], albums))?.picture).toBe('sixties');
    // No overlap: Tidal's ranking.
    expect((await pickArtist('Nirvana', found, ['Something Else'], albums))?.picture).toBe('grunge');
  });
});
