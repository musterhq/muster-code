/**
 * Muster Server web UI: the short first-run checklist, one per kind of person. Pure: what the person has done is read from the
 * server's own state (facts) and from the few places they have opened (seen); nothing here is typed in by hand and nothing
 * here grants or refuses anything (the server decides that; roleReasons.ts only explains it).
 */
import type {OrgRole} from './roleReasons.ts';

export type WelcomeRole = 'admin' | 'lead' | 'reviewer' | 'employee' | 'viewer';
export type WelcomeSeen = 'project' | 'inbox' | 'ticket';
export type WelcomeAction = 'invite' | 'new-project' | 'workers' | 'connect-model' | 'open-project' | 'new-task' | 'add-member' | 'open-inbox' | 'open-ticket' | 'ask';

/** What the server and this browser know about the person. `null` means "not known yet", which never counts as done. */
export interface WelcomeFacts {
  orgRole: OrgRole | null;
  /** Projects the person is on (every project, for an admin). */
  projects: number;
  /** Projects the person owns (an admin owns them all, but is an admin first). */
  owned: number;
  /** Other people on those projects, or on the server for an admin. */
  teammates: number;
  /** Invites the person can see: waiting or used. */
  invites: number;
  workers: number | null;
  modelConnected: boolean | null;
  /** Tickets on the person's projects. */
  tickets: number;
  /** Tickets in review that name this person as the reviewer. */
  reviewing: number;
  /** Chats started here. */
  chats: number;
}

export interface WelcomeStep {
  id: string;
  title: string;
  /** One line: why this step, or what stands in the way. */
  hint: string;
  done: boolean;
  /** The one button on the step; null when nothing can be done from here (the hint says who can). */
  action: {id: WelcomeAction; label: string} | null;
}

export const WELCOME_ROLE_NAME: Record<WelcomeRole, string> = {admin: 'Admin', lead: 'Project lead', reviewer: 'Reviewer', employee: 'Team member', viewer: 'Viewer'};

/** Who this person is for the walkthrough. A reviewer stays a reviewer after the last ticket is decided (`previous`), so the list does not change under them. */
export function welcomeRole(facts: WelcomeFacts, previous?: WelcomeRole | null): WelcomeRole {
  if (facts.orgRole === 'owner' || facts.orgRole === 'admin') return 'admin';
  if (facts.orgRole === 'viewer') return 'viewer';
  if (facts.owned > 0) return 'lead';
  if (facts.reviewing > 0 || previous === 'reviewer') return 'reviewer';
  return 'employee';
}

const act = (id: WelcomeAction, label: string) => ({id, label});

/** The steps for `role`, each ticked from `facts` or `seen`. Four or fewer, so it reads at a glance. */
export function welcomeSteps(role: WelcomeRole, facts: WelcomeFacts, seen: ReadonlySet<WelcomeSeen>): WelcomeStep[] {
  const noProject = facts.projects === 0;
  const ask = {id: 'ask', title: 'Ask for something', hint: 'Start a chat below with what you need; your team’s workers pick it up.', done: facts.chats > 0, action: act('ask', 'Start typing')} satisfies WelcomeStep;
  const readResult: WelcomeStep = {id: 'ticket', title: 'Read a ticket’s result', hint: facts.tickets === 0 ? 'No tickets yet. They appear here as soon as someone adds one.' : 'Each ticket keeps its result, its evidence and who reviewed it.', done: seen.has('ticket'), action: facts.tickets > 0 ? act('open-ticket', 'Open a ticket') : null};
  switch (role) {
    case 'admin': return [
      {id: 'invite', title: 'Invite your team', hint: 'Each person gets a link with the role you choose.', done: facts.teammates > 0 || facts.invites > 0, action: act('invite', 'Invite people')},
      {id: 'project', title: 'Start a project', hint: 'A project holds the tickets, the people and the files for one piece of work.', done: facts.projects > 0, action: act('new-project', 'New project')},
      {id: 'worker', title: 'Add a worker', hint: 'A worker is a computer on this server that does tickets for your team.', done: (facts.workers ?? 0) > 0, action: facts.workers === null ? null : act('workers', 'Add a worker')},
      {id: 'model', title: 'Connect a model', hint: 'Workers and chats need one model connection for the team.', done: facts.modelConnected === true, action: facts.modelConnected === null ? null : act('connect-model', 'Connect a model')},
    ];
    case 'lead': return [
      {id: 'project', title: 'Open your project', hint: 'You own it, so you set who is on it.', done: seen.has('project'), action: act('open-project', 'Open project')},
      {id: 'ticket-add', title: 'Add a ticket', hint: 'Write what you need done; a worker picks it up and a reviewer checks it.', done: facts.tickets > 0, action: act('new-task', 'New ticket')},
      {id: 'member', title: 'Add a teammate', hint: 'Invite someone to this project as an editor or a viewer.', done: facts.teammates > 0, action: act('add-member', 'Add someone')},
      readResult,
    ];
    case 'reviewer': return [
      {id: 'inbox', title: 'Open your Inbox', hint: 'Tickets that need your decision land here first.', done: seen.has('inbox'), action: act('open-inbox', 'Open Inbox')},
      {id: 'ticket', title: 'Open a ticket waiting for you', hint: 'Read the result and the evidence before deciding.', done: seen.has('ticket'), action: facts.tickets > 0 ? act('open-ticket', 'Open a ticket') : null},
      {id: 'decide', title: 'Accept it or send it back', hint: 'Your decision is the one that counts; the ticket records who made it.', done: seen.has('ticket') && facts.reviewing === 0, action: null},
    ];
    case 'viewer': return [
      {id: 'project', title: 'Open a project', hint: noProject ? 'You are not on a project yet. Ask an admin to add you.' : 'You can read everything on it.', done: seen.has('project'), action: noProject ? null : act('open-project', 'Open project')},
      readResult,
    ];
    case 'employee': return [
      {id: 'project', title: 'Open your project', hint: noProject ? 'You are not on a project yet. Ask an admin to add you.' : 'This is where your team’s tickets are.', done: seen.has('project'), action: noProject ? null : act('open-project', 'Open project')},
      {id: 'inbox', title: 'Check your Inbox', hint: 'Questions and decisions waiting for you land here.', done: seen.has('inbox'), action: act('open-inbox', 'Open Inbox')},
      readResult,
      ask,
    ];
  }
}

export function welcomeProgress(steps: readonly WelcomeStep[]): {done: number; total: number; complete: boolean; next: WelcomeStep | null} {
  const done = steps.filter(s => s.done).length;
  return {done, total: steps.length, complete: done === steps.length, next: steps.find(s => !s.done) ?? null};
}
