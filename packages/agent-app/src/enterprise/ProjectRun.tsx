import React, { useEffect, useState } from 'react';
import { AgentAvatar } from './AgentAvatar';
import { agentAvatarKey } from '../shared/agent-avatars';
import './ProjectRun.css';

export type RunAgent = { name: string; avatar: string };
export type RunStep = { at: string; actor: string; phase: string; detail: string };
type Run = Record<string, string>;
const live = new Set(['queued', 'running']);
const labels: Record<string, string> = {
  queued: 'Queued',
  running: 'Running',
  review: 'Ready for review',
  blocked: 'Blocked',
  failed: 'Failed',
};
const conversationId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const progress = /^Agensh · ([^\n·]{1,64}) · ([^\n]{1,64})\n\n/;
export const runPoll = 2500;

export function parseSteps(value: string): RunStep[] {
  let list: unknown;
  try {
    list = JSON.parse(value || '[]');
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  return list.flatMap((item) => {
    if (!item || typeof item !== 'object') return [];
    const { at, actor, phase, detail } = item as Record<string, unknown>;
    if (typeof at !== 'string' || typeof actor !== 'string' || typeof phase !== 'string' || typeof detail !== 'string') return [];
    const header = progress.exec(detail);
    const who = actor.trim() || header?.[1].trim() || '';
    return who ? [{ at, actor: who, phase: phase.trim() || header?.[2].trim() || '', detail: header ? detail.slice(header[0].length) : detail }] : [];
  });
}

export function runLanes(steps: RunStep[]) {
  const groups = new Map<string, RunStep[]>();
  for (const step of steps) groups.set(step.actor, [...(groups.get(step.actor) ?? []), step]);
  return {
    lead: groups.get('Lead'),
    specialists: [...groups].filter(([actor]) => actor !== 'Lead' && actor !== 'Reviewer'),
    reviewer: groups.get('Reviewer'),
  };
}

const slug = (phase: string) => phase.toLowerCase().replace(/[^a-z]+/g, '-');
const summary = (detail: string) => detail.split('\n').find((line) => line.trim())?.trim() ?? '';
const stamp = (at: string) => {
  const date = new Date(at);
  return Number.isNaN(date.getTime()) ? at : date.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'medium' });
};
const withoutFacts = (stage: string, facts: string[]) => {
  const parts = stage.replace(/^Agensh · /, '').split(' · ');
  while (parts.length > 1 && facts.some((fact) => fact.toLowerCase() === parts[0].trim().toLowerCase())) parts.shift();
  return parts.join(' · ').trim();
};

function Lane({ actor, steps }: { actor: string; steps: RunStep[] }) {
  const last = steps[steps.length - 1];
  return (
    <div className="run-lane" data-actor={actor}>
      <div className="run-who">
        <AgentAvatar avatar={agentAvatarKey(actor)} />
        <strong>{actor}</strong>
        {last.phase && <span className="run-phase" data-phase={slug(last.phase)}>{last.phase}</span>}
      </div>
      {summary(last.detail) && <p className="run-detail">{summary(last.detail)}</p>}
      <details>
        <summary>Evidence · {steps.length}</summary>
        <ol>
          {steps.map((step, index) => (
            <li key={index}>
              <small>
                {step.at && <time dateTime={step.at} title={step.at}>{stamp(step.at)}</time>}
                {step.at && step.phase && ' · '}
                {step.phase}
              </small>
              {step.detail && <p>{step.detail}</p>}
            </li>
          ))}
        </ol>
      </details>
    </div>
  );
}

export function ProjectRun({ workspace, project, task, agent, open }: {
  workspace: string; project?:string;
  task: string;
  agent?: RunAgent;
  open?: (conversation: string) => void;
}) {
  const [run, setRun] = useState<Run>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let alive = true;
    let pending = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let last: Run | undefined;
    setRun(undefined);
    setFailed(false);
    const schedule = () => {
      clearTimeout(timer);
      if (alive && last && live.has(last.state)) timer = setTimeout(() => void refresh(), runPoll);
    };
    const refresh = async () => {
      if (!alive || pending) return;
      pending = true;
      clearTimeout(timer);
      try {
        const result = (await window.entry.run('project_run', { workspace, task,...(project?{project}:{}) })) as { revoked?: boolean; rows?: Run[] };
        if (!alive) return;
        const row = result?.revoked ? undefined : result?.rows?.[0];
        last = row && row.task === task && labels[row.state] ? row : undefined;
        setRun(last);
        setFailed(false);
      } catch {
        if (alive) setFailed(true);
      } finally {
        pending = false;
        schedule();
      }
    };
    const focus = () => void refresh();
    void refresh();
    window.addEventListener('focus', focus);
    return () => {
      alive = false;
      clearTimeout(timer);
      window.removeEventListener('focus', focus);
    };
  }, [workspace, task,project]);
  if (!run) return null;
  const steps = parseSteps(run.steps);
  const { lead, specialists, reviewer } = runLanes(steps);
  const executor = steps.some((step) => /\bOmniRoute Executor\b/.test(step.actor + '\n' + step.detail));
  const chat = open && conversationId.test(run.conversation) ? run.conversation : '';
  const facts = [agent?.name, executor ? 'OmniRoute Executor' : '', run.origin ? `From ${run.origin}` : ''].filter(Boolean) as string[];
  const stage = run.stage ? withoutFacts(run.stage, [...facts, 'Lead', labels[run.state] || '']) : '';
  return (
    <section className="project-run" aria-label="Agent activity" data-state={run.state}>
      <header>
        {agent && <AgentAvatar avatar={agent.avatar || agentAvatarKey(agent.name)} />}
        <div>
          <strong>Agent activity</strong>
          {facts.length > 0 && <small>{facts.join(' · ')}</small>}
        </div>
        <span className="run-state" data-state={run.state} role="status">{labels[run.state]}</span>
      </header>
      {stage && stage !== labels[run.state] && <p className="run-stage">{stage}</p>}
      {steps.length > 0 && (
        <div className="run-flow">
          {lead && <Lane actor="Lead" steps={lead} />}
          {specialists.length > 0 && (
            <div className="run-parallel" data-lanes={specialists.length}>
              {specialists.map(([actor, items]) => <Lane key={actor} actor={actor} steps={items} />)}
            </div>
          )}
          {reviewer && <Lane actor="Reviewer" steps={reviewer} />}
        </div>
      )}
      {run.result && (
        <details className="run-result">
          <summary>Result</summary>
          <p>{run.result}</p>
        </details>
      )}
      {failed && <small role="alert">Couldn’t refresh agent activity.</small>}
      {(run.updated || chat) && (
        <footer>
          {run.updated && <small>Updated {stamp(run.updated)}</small>}
          {chat && <button type="button" onClick={() => open?.(chat)}>Open work chat</button>}
        </footer>
      )}
    </section>
  );
}
