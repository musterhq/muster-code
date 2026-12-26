import React, { useCallback, useEffect, useId, useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { loadProviders, openAppSettings, openProjectsScreen } from '../../store';
import { requestNewProject } from '../../projectIntent';
import { useStoreSlice } from '../../useStore';
import { useServerAction } from './serverAction';
import { refreshTeamPolicy, saveTeamPolicy, useTeamPolicy } from '../../teamPolicy';
import type { ServerBridge } from '../../webHost.ts';
import type { useProjectPeople } from './ServerWork';

/** Setup checklist and optional team controls for hosted admins (#1077). Every state comes from the server or the provider list. */
const modes = {auto: 'Automatic', local: 'Local only', hindsight: 'Remote', off: 'Off'};
type State = 'loading' | 'done' | 'todo' | 'unavailable';
type Action = { label: string; run: () => void };

function Step({ id, state, title, detail, action }: { id: string; state: State; title: string; detail: string; action?: Action }): React.ReactElement {
  return <li className="team-setup-step" data-setup-step={id} data-state={state} aria-busy={state === 'loading' || undefined}>
    <span className="team-setup-mark" aria-hidden="true">{state === 'done' ? <Check size={13}/> : <Circle size={13}/>}</span>
    <span className="preference-copy"><strong>{title}</strong><span role={state === 'unavailable' ? 'status' : undefined}>{detail}</span></span>
    {action && <button type="button" className="settings-button secondary" aria-label={`${action.label}: ${title}`} onClick={action.run}>{action.label}</button>}
  </li>;
}

export function TeamSetup({ server, projects }: { server: ServerBridge; projects: ReturnType<typeof useProjectPeople> }): React.ReactElement {
  const me = server.info().user?.id;
  const [memory, setMemory] = useState<string | null | false>(null); // null loading, false unavailable
  const providers = useStoreSlice('providers').providers;
  const { policy, loaded } = useTeamPolicy();
  const [error, setError] = useState('');
  const { busy, guarded } = useServerAction();
  const readMemory = useCallback(() => {
    let live = true;
    setMemory(null);
    server.invoke<{engine: keyof typeof modes; locked: boolean}>('server.memory.get').then(view => {
      if (live) setMemory(view && Object.hasOwn(modes, view.engine) && typeof view.locked === 'boolean'
        ? `${modes[view.engine]} · ${view.locked ? 'Enforced' : 'Account choice allowed'}` : false);
    }, () => { if (live) setMemory(false); });
    return () => { live = false; };
  }, [server]);
  useEffect(() => { void loadProviders(); return readMemory(); }, [readMemory]);

  const list = projects.error ? null : projects.value;
  const teams: State = list === null ? (projects.error ? 'unavailable' : 'loading') : list.length ? 'done' : 'todo';
  const shared: State = list === null ? teams : list.some(team => team.members.some(m => m.userId !== me && m.status === 'active')) ? 'done' : 'todo';
  const provider: State = providers.phase === 'ready' ? ((providers.value ?? []).some(p => p.available) ? 'done' : 'todo') : providers.phase === 'error' ? 'unavailable' : 'loading';
  const mem: State = memory === null ? 'loading' : memory === false ? 'unavailable' : 'done';
  const retryProjects: Action = { label: 'Retry', run: projects.reload };

  const editable = Boolean(policy?.canManage);
  const reason = busy ? 'Saving…' : !loaded ? 'Loading team settings…' : !policy ? 'Team settings are unavailable on this server.' : !policy.canManage ? 'Only team managers can change this.' : '';
  const change = (patch: Partial<{ personalAgents: boolean; showModelControls: boolean }>) => {
    if (!policy) return;
    void guarded(() => saveTeamPolicy({ personalAgents: policy.personalAgents, showModelControls: policy.showModelControls, ...patch }).then(() => setError(''), () => {
      setError('Could not save this change. The latest team settings have been reloaded.');
      refreshTeamPolicy();
    }));
  };
  const reasonId = useId();
  const row = (title: string, text: string, label: string, key: 'personalAgents' | 'showModelControls') => {
    const id = `${reasonId}-${key}`, checked = policy?.[key] === true;
    return <div className="preference-row" role="group" aria-labelledby={`${id}-t`}>
      <span className="preference-copy"><strong id={`${id}-t`}>{title}</strong><span id={`${id}-d`}>{text}</span></span>
      <span className="preference-control">
        <button type="button" role="switch" className="preference-switch" aria-label={label} aria-checked={checked} aria-describedby={`${id}-d${reason ? ` ${reasonId}` : ''}`}
          disabled={busy || !editable} onClick={() => change({ [key]: !checked })}><span/></button>
      </span>
    </div>;
  };
  return <section aria-label="Team setup" className="team-setup">
    <h3 className="preference-group-title">Set up your team</h3>
    <ol className="team-setup-steps">
      <Step id="teams" state={teams} title="Workspaces" detail={teams === 'unavailable' ? 'Workspaces could not be loaded.' : teams === 'loading' ? 'Checking…' : `${list!.length} ${list!.length === 1 ? 'workspace' : 'workspaces'}`}
        action={teams === 'unavailable' ? retryProjects : teams === 'todo' ? { label: 'Create', run: () => requestNewProject(openProjectsScreen) } : teams === 'done' ? { label: 'Manage', run: openProjectsScreen } : undefined}/>
      <Step id="provider" state={provider} title="Model provider" detail={provider === 'loading' ? 'Checking…' : provider === 'unavailable' ? 'Providers could not be loaded.' : provider === 'done' ? 'Ready for new chats' : 'Connect a provider to start chatting.'}
        action={provider === 'unavailable' ? { label: 'Retry', run: () => void loadProviders(true) } : provider === 'loading' ? undefined : { label: provider === 'done' ? 'Manage' : 'Connect', run: () => openAppSettings('providers') }}/>
      <Step id="access" state={shared} title="Workspace access" detail={shared === 'unavailable' ? 'Access could not be loaded.' : shared === 'loading' ? 'Checking…' : shared === 'done' ? 'Shared with active teammates' : 'Give a teammate access.'}
        action={shared === 'unavailable' ? retryProjects : shared === 'loading' ? undefined : { label: 'Manage', run: () => document.getElementById('team-project-access')?.focus() }}/>
      <Step id="memory" state={mem} title="Organisation memory" detail={memory === null ? 'Checking…' : memory === false ? 'Memory settings could not be loaded.' : memory}
        action={mem === 'unavailable' ? { label: 'Retry', run: readMemory } : mem === 'loading' ? undefined : { label: 'Review', run: () => openAppSettings('memory') }}/>
    </ol>
    <div className="preference-group">
      {row('Personal agents', 'Let people keep a private agent. Off by default.', 'Personal agents', 'personalAgents')}
      {row('Model controls for employees', 'Employees use the default model unless this is on.', 'Show model controls to employees', 'showModelControls')}
    </div>
    {reason && <p id={reasonId} className="project-edit-hint ws-settings-hint" role="status">{reason}</p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
