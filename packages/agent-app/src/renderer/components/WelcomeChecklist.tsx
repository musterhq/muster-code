import React from 'react';
import {Check, Circle, CircleHelp} from 'lucide-react';
import {isWebHost} from '../webHost';
import {openAppSettings, openProjectsScreen} from '../store';
import {openProject} from '../projectFocus';
import {requestNewProject} from '../projectIntent';
import {requestProjectAction} from '../projectActionIntent';
import {openHub, useHubRoute} from '../hubStore';
import {useStoreSelector} from '../useStore';
import {openNewChat} from '../newChatDraft';
import {focusComposer} from '../focus';
import {openSetupGuide} from '../setupFlow';
import {markSeen, replayWelcome, skipWelcome, useWelcome, useWelcomeSkipped, type WelcomeModel} from '../welcome';
import type {WelcomeAction, WelcomeRole} from '../welcomeSteps';
import {openNewTask} from './WorkShortcuts';
import './welcome-checklist.css';

const AS: Record<WelcomeRole, string> = {admin: 'an admin', lead: 'a project lead', reviewer: 'a reviewer', employee: 'a team member', viewer: 'a viewer'};

/** Settings › Server is one long page: scroll to the part the step is about once it has drawn. */
const settingsAt = (id: string) => { openAppSettings('server'); window.setTimeout(() => { const el = document.getElementById(id); el?.scrollIntoView?.({block: 'start'}); el?.focus?.({preventScroll: true}); }, 250); };

function run(action: WelcomeAction, model: WelcomeModel): void {
  switch (action) {
    case 'invite': return settingsAt('server-invites');
    case 'workers': return settingsAt('server-workers');
    case 'connect-model': return openSetupGuide('connect', {addConnection: true});
    case 'new-project': return requestNewProject(openProjectsScreen);
    case 'open-project': return model.projectId ? openProject(model.projectId) : openProjectsScreen();
    // The project page opens the form itself once it is on screen (projectActionIntent), so nothing here waits on a timer.
    case 'add-member': return model.projectId ? requestProjectAction(model.projectId, 'add-member', () => openProject(model.projectId!)) : openProjectsScreen();
    case 'new-task': return model.projectId ? requestProjectAction(model.projectId, 'new-task', () => openProject(model.projectId!)) : (openProjectsScreen(), openNewTask());
    case 'open-inbox': return openHub('inbox');
    case 'open-ticket': return model.ticketId ? openHub('task', model.ticketId) : openHub('tasks');
    case 'ask': focusComposer(); return;
  }
}

/** Help › Welcome guide: the checklist again, on the home page, with what is already done ticked. */
export function showWelcomeGuide(): void { replayWelcome(); openNewChat(); window.setTimeout(() => document.getElementById('welcome-checklist')?.scrollIntoView?.({block: 'center'}), 120); }

/**
 * The first-run checklist on the home page of Muster Server's web UI. It ticks itself from the server's own state, says in one
 * line why each step matters, and can be skipped for good; Help brings it back. `fallback` shows when it is hidden.
 */
export function WelcomeChecklist({fallback = null}: {fallback?: React.ReactNode}): React.ReactElement | null {
  const model = useWelcome(), skipped = useWelcomeSkipped();
  if (!isWebHost()) return null;
  // While the server answers, the card's room is held (not the hint), so the heading above it does not jump when it arrives.
  if (!model) return skipped ? <>{fallback}</> : <div className="welcome welcome-pending" aria-hidden="true"/>;
  if (!model.visible) return <>{fallback}</>;
  const {steps, progress, role} = model;
  const next = progress.next;
  return <section id="welcome-checklist" className="welcome" aria-labelledby="welcome-title" data-testid="welcome-checklist" data-complete={progress.complete || undefined}>
    <header className="welcome-head">
      <div className="welcome-titles">
        <h3 id="welcome-title">{progress.complete ? 'You are set up' : `Getting started as ${AS[role]}`}</h3>
        <p className="welcome-count" role="status">{progress.complete ? 'Everything on this list is done.' : `${progress.done} of ${progress.total} done`}</p>
      </div>
      <button type="button" className="welcome-skip" onClick={() => skipWelcome()}>{progress.complete ? 'Close' : 'Skip'}</button>
    </header>
    <div className="welcome-bar" role="progressbar" aria-label="Getting started" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}><span style={{width: `${progress.total ? Math.round(100 * progress.done / progress.total) : 0}%`}}/></div>
    <ol className="welcome-steps">{steps.map(step => <li key={step.id} className="welcome-step" data-done={step.done || undefined} data-next={step === next || undefined}>
      <span className="welcome-tick" aria-hidden="true">{step.done ? <Check size={12}/> : <Circle size={12}/>}</span>
      <span className="welcome-text"><span className="welcome-title">{step.title}<span className="visually-hidden">{step.done ? ', done' : ''}</span></span><span className="welcome-hint">{step.hint}</span></span>
      {step.action && !step.done && <button type="button" className={step === next ? 'settings-button' : 'settings-button secondary'} onClick={() => run(step.action!.id, model)}>{step.action.label}</button>}
    </li>)}</ol>
    {role === 'viewer' && <p className="welcome-note">You have view-only access, so there is nothing to change here. An admin can make you a member.</p>}
  </section>;
}

/** The sidebar's way back to the checklist. Web only. */
export function WelcomeGuideButton(): React.ReactElement | null {
  if (!isWebHost()) return null;
  return <button type="button" className="nav-footer-action" onClick={showWelcomeGuide}><CircleHelp size={15} aria-hidden="true"/><span>Welcome guide</span></button>;
}

/** Notes which of the pages the checklist asks about the person has opened; mounted once, for the web UI only. */
export function WelcomeTracker(): null {
  const screen = useStoreSelector(state => state.screen);
  const route = useHubRoute();
  React.useEffect(() => {
    if (!isWebHost() || screen !== 'hub') return;
    if (route.page === 'inbox') markSeen('inbox');
    else if (route.page === 'task') markSeen('ticket');
    else if (route.page === 'project' || route.page === 'dashboard' || route.page === 'tasks') markSeen('project');
  }, [screen, route.page]);
  return null;
}
