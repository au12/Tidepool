import { create } from 'zustand';
import { load, save } from '../lib/storage';

/** Which Navidrome library to browse when the account can see more than one (null = all of them). */
export const useLibraryScope = create<{ folderId: number | null; setFolder: (id: number | null) => void }>((set) => ({
  folderId: load<number | null>('libraryFolder', null),
  setFolder: (id) => {
    save('libraryFolder', id);
    set({ folderId: id });
  },
}));
