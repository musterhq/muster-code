/**
 * One live read of a project's work (tickets, decisions, activity, the lead's proposals) for everything on screen that shows it: the Dashboard,
 * the board, the settings cards, a plan inside the conversation. Views share the read and its change events, so none is left on an old board and a
 * page with ten plans on it still asks the server once.
 *
 * It lives as long as something shows the project, and a few seconds more, so moving between the conversation and the board does not start from blank.
 */
import {useCallback, useSyncExternalStore} from 'react';
import type {ProjectWorkState} from '../shared/domains/projects-protocol';
import {ProjectEventCursor, replayProjectEvents} from '../shared/project-events';
import {invoke} from './bridge';

interface Shown { work: ProjectWorkState | null; error: string }
interface Entry { shown: Shown; views: Set<() => void>; read: number; busySince: number; again: boolean; stop: (() => void) | null; drop: ReturnType<typeof setTimeout> | null }

/** PRJ-07: last applied project change-feed sequence. Only the shared read consumes it: two consumers would each see half the events. */
const cursor = new ProjectEventCursor();
const entries = new Map<string, Entry>();
const NOTHING: Shown = {work: null, error: ''};
/** How long the read stays live after the last view closes. */
const LINGER_MS = 5_000;
/** A read that has not answered for this long no longer holds back a newer one. */
const STUCK_MS = 10_000;

function show(e: Entry, next: Partial<Shown>) { e.shown = {...e.shown, ...next}; for (const view of [...e.views]) view(); }

function read(projectId: string) {
  const e = entries.get(projectId); if (!e) return;
  // A burst of changes while one read is under way is one more read after it, not one each.
  if (e.busySince && Date.now() - e.busySince < STUCK_MS) { e.again = true; return; }
  const mine = ++e.read; e.busySince = Date.now(); e.again = false;
  if (e.shown.error) show(e, {error: ''});
  const landed = (next: Partial<Shown>) => {
    if (entries.get(projectId) !== e || mine !== e.read) return;
    e.busySince = 0; show(e, next);
    if (e.again) read(projectId);
  };
  invoke('project.work', {projectId, activityLimit: 100}).then(
    work => { if (mine === e.read && work?.eventSeq !== undefined) cursor.reset(projectId, work.eventSeq); landed({work, error: ''}); },
    cause => landed({error: cause instanceof Error ? cause.message : 'Could not load project state.'}));
}

/** Follows the project's changes. Events are not sent to a hidden window: on return, what was missed is replayed from the last one seen. */
function follow(projectId: string): () => void {
  const off = window.muster?.subscribe(event => { if (event.type === 'projectChanged' && event.projectId === projectId && cursor.observe(projectId, event.seq) !== 'duplicate') read(projectId); });
  const replay = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
    if (cursor.last(projectId) === undefined) return;
    void replayProjectEvents(projectId, cursor, after => invoke('project.events', {projectId, after})).then(result => { if (result.changed) read(projectId); }).catch(() => {});
  };
  window.addEventListener('focus', replay); document.addEventListener('visibilitychange', replay);
  return () => { off?.(); window.removeEventListener('focus', replay); document.removeEventListener('visibilitychange', replay); };
}

function join(projectId: string, view: () => void): () => void {
  let e = entries.get(projectId);
  if (!e) { e = {shown: NOTHING, views: new Set(), read: 0, busySince: 0, again: false, stop: null, drop: null}; entries.set(projectId, e); }
  const entry = e, first = entry.views.size === 0;
  if (entry.drop) { clearTimeout(entry.drop); entry.drop = null; }
  entry.views.add(view);
  entry.stop ??= follow(projectId);
  if (first) read(projectId);
  return () => {
    entry.views.delete(view);
    if (entry.views.size || entry.drop) return;
    entry.drop = setTimeout(() => { entry.drop = null; if (entry.views.size) return; entry.stop?.(); entry.stop = null; if (entries.get(projectId) === entry) entries.delete(projectId); }, LINGER_MS);
    (entry.drop as {unref?: () => void}).unref?.();
  };
}

/** The project's work, shared by every view of it. `null` until the first read answers. */
export function useProjectWork(projectId: string, enabled = true): {work: ProjectWorkState | null; error: string; reload: () => void} {
  const shown = useSyncExternalStore(
    useCallback(view => enabled ? join(projectId, view) : () => {}, [projectId, enabled]),
    () => enabled ? entries.get(projectId)?.shown ?? NOTHING : NOTHING, () => NOTHING);
  const reload = useCallback(() => read(projectId), [projectId]);
  return {work: shown.work, error: shown.error, reload};
}
