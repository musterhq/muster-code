/**
 * #1331: saved views for any list screen. A kind names its storage key, how its settings are cleaned and compared, and the
 * words its menu and dialog use; the Pull requests and Issues screens each bind one. Views live on this computer. The
 * schema checks are written by hand.
 *
 * Portions derived from T3 Code (packages/client-runtime/src/savedViews.ts and apps/web/src/components/SavedViewsMenu.tsx at
 * 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
export type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;
export const SAVED_VIEW_NAME_MAX_LENGTH = 80;

export interface SavedView<P> {readonly id: string; readonly name: string; readonly preferences: P}
export interface SavedViewsKind<P> {
  readonly storageKey: string;
  /** Only what a view keeps, with every value checked; anything unknown is dropped. */
  readonly normalize: (raw: unknown) => P;
  /** Two settings with the same key are the same view (label order aside). */
  readonly key: (preferences: P) => string;
  readonly suggestedName: (preferences: P) => string;
  readonly placeholder: string;
  /** The menu button's name while no view is chosen ("Saved pull request views"). */
  readonly menuLabel: string;
  /** "PR view": the dialog says Save PR view, Rename PR view. */
  readonly dialogNoun: string;
  /** "pull request views": the storage failure says Could not save pull request views. */
  readonly storageNoun: string;
}

const storageOf = (storage?: PreferenceStorage) => storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);

export function readSavedViewsOf<P>(kind: SavedViewsKind<P>, storage?: PreferenceStorage): SavedView<P>[] {
  try {
    const raw = JSON.parse(storageOf(storage)?.getItem(kind.storageKey) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(view => view && typeof view.id === 'string' && view.id && typeof view.name === 'string' && view.name.trim() && view.name.length <= SAVED_VIEW_NAME_MAX_LENGTH)
      .map(view => ({id: view.id, name: view.name, preferences: kind.normalize(view.preferences)}));
  } catch { return []; }
}
/** True when the views were written (and read back the same). */
export function writeSavedViewsOf<P>(kind: SavedViewsKind<P>, views: ReadonlyArray<SavedView<P>>, storage?: PreferenceStorage): boolean {
  try {
    const store = storageOf(storage);
    if (!store) return false;
    const text = JSON.stringify(views);
    store.setItem(kind.storageKey, text);
    return store.getItem(kind.storageKey) === text;
  } catch { return false; }
}

export function savedViewMatchesOf<P>(kind: SavedViewsKind<P>, view: SavedView<P>, preferences: P): boolean {
  return kind.key(view.preferences) === kind.key(preferences);
}

export function savedViewNameError(name: string, views: ReadonlyArray<{readonly id: string; readonly name: string}>, editingId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a name for this view.';
  if (trimmed.length > SAVED_VIEW_NAME_MAX_LENGTH) return `Use ${SAVED_VIEW_NAME_MAX_LENGTH} characters or fewer.`;
  return views.some(view => view.id !== editingId && view.name.toLowerCase() === trimmed.toLowerCase()) ? 'A view with this name already exists.' : null;
}

/** The view a list shows as chosen: the one picked or last matched, else the first match. */
export function savedViewSelectionOf<P>(kind: SavedViewsKind<P>, views: ReadonlyArray<SavedView<P>>, selectedId: string | null, preferences: P): {view: SavedView<P> | undefined; modified: boolean} {
  const selected = views.find(view => view.id === selectedId);
  if (selected) return {view: selected, modified: !savedViewMatchesOf(kind, selected, preferences)};
  return {view: views.find(view => savedViewMatchesOf(kind, view, preferences)), modified: false};
}
