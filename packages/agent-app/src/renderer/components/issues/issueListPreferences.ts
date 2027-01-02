/**
 * #1331 Issues screen: the list controls a person can keep (state, involvement, folder, tracker, search, labels, assignee,
 * order), their storage on this computer, and the saved-views kind. `who`, `status`, `label` and `order` keep the upstream
 * names.
 *
 * Portions derived from T3 Code (apps/web/src/components/issue/issueListPreferences.ts and issueSavedViews.ts at
 * 62a7f1bc), Copyright (c) 2026 T3 Tools Inc., MIT License. See THIRD_PARTY_NOTICES.md.
 */
import type {IssueInvolvement, IssueListState} from '../../../shared/domains/github-protocol.ts';
import type {PreferenceStorage, SavedViewsKind} from '../pulls/savedViews.ts';

export interface IssueListPreferences {
  readonly who: IssueInvolvement;
  readonly status: IssueListState;
  /** One folder only; absent reads every folder in the workspace. */
  readonly folderId?: string | undefined;
  /** One tracker host only. */
  readonly host?: string | undefined;
  readonly q?: string | undefined;
  readonly label?: ReadonlyArray<string> | undefined;
  readonly assignee?: string | undefined;
  readonly order?: 'created' | undefined;
}

export const DEFAULT_ISSUE_LIST_PREFERENCES: IssueListPreferences = {who: 'all', status: 'open'};
export const ISSUE_LIST_PREFERENCES_KEY = 'muster.issues.preferences.v1';
export const ISSUE_SAVED_VIEWS_KEY = 'muster.issues.savedViews.v1';
const TEXT_MAX = 200;
const LABELS_MAX = 20;
const WHO: ReadonlySet<string> = new Set(['all', 'assigned', 'authored', 'mentioned']);
const STATUS: ReadonlySet<string> = new Set(['open', 'closed', 'all']);
const bound = (value: unknown) => typeof value === 'string' ? [...value].slice(0, TEXT_MAX).join('') : undefined;

/** Only what the list keeps, with every value checked; anything unknown is dropped. */
export function issueListPreferences(raw: unknown): IssueListPreferences {
  const value = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {};
  const text = (key: string) => { const out = bound(value[key])?.trim(); return out ? {[key]: out} : {}; };
  const label = Array.isArray(value.label) ? value.label.filter((entry): entry is string => typeof entry === 'string' && !!entry.trim()).slice(0, LABELS_MAX).map(entry => bound(entry)!) : [];
  return {
    who: typeof value.who === 'string' && WHO.has(value.who) ? value.who as IssueInvolvement : 'all',
    status: typeof value.status === 'string' && STATUS.has(value.status) ? value.status as IssueListState : 'open',
    ...text('folderId'), ...text('host'), ...text('q'), ...text('assignee'),
    ...(label.length ? {label} : {}),
    ...(value.order === 'created' ? {order: 'created' as const} : {}),
  };
}

const storageOf = (storage?: PreferenceStorage) => storage ?? (typeof localStorage === 'undefined' ? undefined : localStorage);
export function readIssueListPreferences(storage?: PreferenceStorage): IssueListPreferences {
  try {
    const raw = storageOf(storage)?.getItem(ISSUE_LIST_PREFERENCES_KEY);
    return raw ? issueListPreferences(JSON.parse(raw)) : DEFAULT_ISSUE_LIST_PREFERENCES;
  } catch { return DEFAULT_ISSUE_LIST_PREFERENCES; }
}
export function writeIssueListPreferences(preferences: IssueListPreferences, storage?: PreferenceStorage): void {
  try { storageOf(storage)?.setItem(ISSUE_LIST_PREFERENCES_KEY, JSON.stringify(issueListPreferences(preferences))); } catch { /* private window: the list still works */ }
}

export const ISSUE_SAVED_VIEWS: SavedViewsKind<IssueListPreferences> = {
  storageKey: ISSUE_SAVED_VIEWS_KEY,
  normalize: issueListPreferences,
  key: preferences => {
    const normalized = issueListPreferences(preferences);
    return JSON.stringify({...normalized, label: normalized.label ? [...normalized.label].sort() : undefined});
  },
  suggestedName: preferences => preferences.who === 'assigned' ? 'Issues Assigned to Me' : '',
  placeholder: 'Issues Assigned to Me',
  menuLabel: 'Saved issue views',
  dialogNoun: 'issue view',
  storageNoun: 'issue views',
};
