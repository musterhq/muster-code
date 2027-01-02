/**
 * #1331 Pull requests screen: the list controls a person can keep (state, involvement, search, filters, sort), their
 * storage on this computer, and saved views. Ported from an MIT-licensed upstream (see THIRD_PARTY_NOTICES.md); the
 * schema checks are written by hand instead of with a schema library.
 */
import type {PullRequestInvolvement, PullRequestListFilters, PullRequestListState} from '../../../shared/domains/github-protocol.ts';
import type {PullRequestListSort} from './pullRequestList.logic.ts';

export interface PullRequestListPreferences {
  readonly involvement: PullRequestInvolvement;
  readonly state: PullRequestListState;
  /** One folder only; absent reads every folder in the workspace. */
  readonly folderId?: string | undefined;
  readonly q?: string | undefined;
  readonly draft?: 'only' | 'hide' | undefined;
  readonly review?: NonNullable<PullRequestListFilters['review']> | undefined;
  readonly checks?: NonNullable<PullRequestListFilters['checks']> | undefined;
  readonly author?: string | undefined;
  readonly labels?: ReadonlyArray<string> | undefined;
  readonly sort?: PullRequestListSort | undefined;
}

export const DEFAULT_PULL_REQUEST_LIST_PREFERENCES: PullRequestListPreferences = {involvement: 'all', state: 'open'};
export const PULL_REQUEST_LIST_PREFERENCES_KEY = 'muster.pulls.preferences.v1';
export const PULL_REQUEST_SAVED_VIEWS_KEY = 'muster.pulls.savedViews.v1';
const TEXT_MAX = 200;
const LABELS_MAX = 10;
export const SAVED_VIEW_NAME_MAX_LENGTH = 80;

const INVOLVEMENTS: ReadonlySet<string> = new Set(['all', 'reviewing', 'authored', 'watching']);
const STATES: ReadonlySet<string> = new Set(['all', 'open', 'closed', 'merged']);
const SORTS: ReadonlySet<string> = new Set(['ready', 'blocked', 'updated', 'newest', 'oldest', 'largest', 'smallest']);
const REVIEWS: ReadonlySet<string> = new Set(['approved', 'changes-requested', 'review-required', 'none']);
const bound = (value: unknown) => typeof value === 'string' ? [...value].slice(0, TEXT_MAX).join('') : undefined;

/** Only what a view keeps, with every value checked; anything unknown is dropped. */
export function pullRequestListPreferences(raw: unknown): PullRequestListPreferences {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const text = (key: string) => { const out = bound(value[key]); return out ? {[key]: out} : {}; };
  const labels = Array.isArray(value.labels) ? value.labels.filter((label): label is string => typeof label === 'string' && !!label).slice(0, LABELS_MAX).map(label => bound(label)!) : [];
  return {
    involvement: typeof value.involvement === 'string' && INVOLVEMENTS.has(value.involvement) ? value.involvement as PullRequestInvolvement : 'all',
    state: typeof value.state === 'string' && STATES.has(value.state) ? value.state as PullRequestListState : 'open',
    ...text('folderId'), ...text('q'), ...text('author'),
    ...(value.draft === 'only' || value.draft === 'hide' ? {draft: value.draft} : {}),
    ...(typeof value.review === 'string' && REVIEWS.has(value.review) ? {review: value.review as NonNullable<PullRequestListFilters['review']>} : {}),
    ...(value.checks === 'passing' || value.checks === 'failing' ? {checks: value.checks} : {}),
    ...(labels.length ? {labels} : {}),
    ...(typeof value.sort === 'string' && SORTS.has(value.sort) && value.sort !== 'ready' ? {sort: value.sort as PullRequestListSort} : {}),
  };
}

export function listFilters(preferences: PullRequestListPreferences): PullRequestListFilters {
  return {
    ...(preferences.draft ? {draft: preferences.draft} : {}),
    ...(preferences.review ? {review: preferences.review} : {}),
    ...(preferences.checks ? {checks: preferences.checks} : {}),
    ...(preferences.author ? {author: preferences.author} : {}),
    ...(preferences.labels?.length ? {labels: [...preferences.labels]} : {}),
  };
}

type PreferenceStorage = Pick<Storage, 'getItem' | 'setItem'>;
const storageOf = (storage?: PreferenceStorage) => storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);

export function readPullRequestListPreferences(storage?: PreferenceStorage): PullRequestListPreferences {
  try {
    const raw = storageOf(storage)?.getItem(PULL_REQUEST_LIST_PREFERENCES_KEY);
    return raw ? pullRequestListPreferences(JSON.parse(raw)) : DEFAULT_PULL_REQUEST_LIST_PREFERENCES;
  } catch { return DEFAULT_PULL_REQUEST_LIST_PREFERENCES; }
}
export function writePullRequestListPreferences(preferences: PullRequestListPreferences, storage?: PreferenceStorage): void {
  try { storageOf(storage)?.setItem(PULL_REQUEST_LIST_PREFERENCES_KEY, JSON.stringify(pullRequestListPreferences(preferences))); } catch { /* private window: the list still works */ }
}

// ---------------------------------------------------------------------------
// Saved views

export interface SavedView {readonly id: string; readonly name: string; readonly preferences: PullRequestListPreferences}

export function readSavedViews(storage?: PreferenceStorage): SavedView[] {
  try {
    const raw = JSON.parse(storageOf(storage)?.getItem(PULL_REQUEST_SAVED_VIEWS_KEY) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw.filter(view => view && typeof view.id === 'string' && view.id && typeof view.name === 'string' && view.name.trim() && view.name.length <= SAVED_VIEW_NAME_MAX_LENGTH)
      .map(view => ({id: view.id, name: view.name, preferences: pullRequestListPreferences(view.preferences)}));
  } catch { return []; }
}
/** True when the views were written (and read back the same). */
export function writeSavedViews(views: ReadonlyArray<SavedView>, storage?: PreferenceStorage): boolean {
  try {
    const store = storageOf(storage);
    if (!store) return false;
    const text = JSON.stringify(views);
    store.setItem(PULL_REQUEST_SAVED_VIEWS_KEY, text);
    return store.getItem(PULL_REQUEST_SAVED_VIEWS_KEY) === text;
  } catch { return false; }
}

const viewKey = (preferences: PullRequestListPreferences) => {
  const normalized = pullRequestListPreferences(preferences);
  return JSON.stringify({...normalized, labels: normalized.labels ? [...normalized.labels].sort() : undefined});
};
export function savedViewMatches(view: SavedView, preferences: PullRequestListPreferences): boolean {
  return viewKey(view.preferences) === viewKey(preferences);
}

export function savedViewNameError(name: string, views: ReadonlyArray<SavedView>, editingId?: string): string | null {
  const trimmed = name.trim();
  if (!trimmed) return 'Enter a name for this view.';
  if (trimmed.length > SAVED_VIEW_NAME_MAX_LENGTH) return `Use ${SAVED_VIEW_NAME_MAX_LENGTH} characters or fewer.`;
  return views.some(view => view.id !== editingId && view.name.toLowerCase() === trimmed.toLowerCase()) ? 'A view with this name already exists.' : null;
}

/** The view a list shows as chosen: the one picked or last matched, else the first match. */
export function savedViewSelection(views: ReadonlyArray<SavedView>, selectedId: string | null, preferences: PullRequestListPreferences): {view: SavedView | undefined; modified: boolean} {
  const selected = views.find(view => view.id === selectedId);
  if (selected) return {view: selected, modified: !savedViewMatches(selected, preferences)};
  return {view: views.find(view => savedViewMatches(view, preferences)), modified: false};
}

export function suggestedViewName(preferences: PullRequestListPreferences): string {
  return preferences.involvement === 'reviewing' ? 'PRs Requesting My Review' : preferences.involvement === 'watching' ? 'PRs I’m Watching' : '';
}
