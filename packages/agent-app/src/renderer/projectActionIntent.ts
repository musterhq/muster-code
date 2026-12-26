/**
 * "New ticket" or "Add someone" from outside a project (the first-run checklist): the project opens, and the form opens once that
 * project's page is actually on screen. The page takes the request when it mounts, or on the event if it is already up; no timer.
 */
export type ProjectAction = 'new-task' | 'add-member';
const EVENT = 'muster:project-action';
let pending: {projectId: string; action: ProjectAction} | null = null;

export function requestProjectAction(projectId: string, action: ProjectAction, open: () => void): void {
  pending = {projectId, action};
  open();
  window.dispatchEvent(new Event(EVENT));
}

/** Reads the request for this project without taking it (a parent page that must first show the right tab). */
export function peekProjectAction(projectId: string): ProjectAction | null {
  return pending?.projectId === projectId ? pending.action : null;
}

/** Takes the request if it is this action for this project: true once per request. */
export function takeProjectAction(projectId: string, action: ProjectAction): boolean {
  if (pending?.projectId !== projectId || pending.action !== action) return false;
  pending = null;
  return true;
}

/** Calls `listener` with the action asked for this project: once at mount if one is waiting, and whenever one is asked later. */
export function onProjectAction(projectId: string, listener: (action: ProjectAction) => void): () => void {
  const check = () => { const action = peekProjectAction(projectId); if (action) listener(action); };
  check();
  window.addEventListener(EVENT, check);
  return () => window.removeEventListener(EVENT, check);
}
