import React, { useEffect, useState } from 'react';
import { Check, Circle } from 'lucide-react';
import { loadProviders, openAppSettings, openProjectsScreen } from '../../store';
import { requestNewProject } from '../../projectIntent';
import { useStoreSlice } from '../../useStore';
import { useServerAction } from './serverAction';
import { loadTeamPolicy, saveTeamPolicy, useTeamPolicy } from '../../teamPolicy';
import type { ServerBridge } from '../../webHost.ts';

/** Setup checklist and optional team controls for hosted admins (#1077). Every state comes from the server or the provider list. */
import type { useProjectPeople } from './ServerWork';
const modes = {auto: 'Automatic', local: 'Local only', hindsight: 'Remote', off: 'Off'};

function Step({ id, done, title, detail, action }: { id: string; done: boolean | null; title: string; detail: string; action?: { label: string; run: () => void } }): React.ReactElement {
  return <li className="team-setup-step" data-setup-step={id} data-state={done === null ? 'loading' : done ? 'done' : 'todo'}>
    <span className="team-setup-mark" aria-hidden="true">{done ? <Check size={13}/> : <Circle size={13}/>}</span>
    <span className="preference-copy"><strong>{title}</strong><span>{detail}</span></span>
    {action && <button type="button" className="settings-button secondary" onClick={action.run}>{action.label}</button>}
  </li>;
}

export function TeamSetup({ server, projects }: { server: ServerBridge; projects: ReturnType<typeof useProjectPeople> }): React.ReactElement {
  const teams = projects.error ? null : projects.value;
  const [memory, setMemory] = useState<string | null>(null);
  const providers = useStoreSlice('providers').providers;
  const { policy, loaded } = useTeamPolicy();
  const [error, setError] = useState('');
  const { busy, guarded } = useServerAction();
  useEffect(() => {
    let live = true;
    void loadProviders();
    server.invoke<{engine: keyof typeof modes; locked: boolean}>('server.memory.get').then(view => {
      if (live) setMemory(view && Object.hasOwn(modes, view.engine) && typeof view.locked === 'boolean'
        ? `${modes[view.engine]} · ${view.locked ? 'Enforced' : 'Account choice allowed'}` : '');
    }, () => { if (live) setMemory(''); });
    return () => { live = false; };
  }, [server]);
  const ready = providers.phase === 'ready' ? (providers.value ?? []).some(provider => provider.available) : null;
  const shared = teams?.some(team => team.members.some(m => m.userId !== server.info().user?.id && m.status === 'active')) ?? null;
  const editable = Boolean(policy?.canManage);
  const change = (patch: Partial<{ personalAgents: boolean; showModelControls: boolean }>) => {
    if (!policy) return;
    void guarded(() => saveTeamPolicy({ personalAgents: policy.personalAgents, showModelControls: policy.showModelControls, ...patch }).then(() => setError(''), () => {
      setError('Could not confirm this change. Check the team settings and try again.');
      loadTeamPolicy();
    }));
  };
  const toggle = (label: string, checked: boolean, key: 'personalAgents' | 'showModelControls') =>
    <button type="button" role="switch" className="preference-switch" aria-label={label} aria-checked={checked} disabled={busy || !editable} onClick={() => change({ [key]: !checked })}><span/></button>;
  return <section aria-label="Team setup" className="team-setup">
    <h3 className="preference-group-title">Set up your team</h3>
    <ol className="team-setup-steps">
      <Step id="teams" done={teams === null ? null : teams.length > 0} title="Workspaces" detail={teams ? `${teams.length} ${teams.length === 1 ? 'workspace' : 'workspaces'}` : projects.error ? 'Unavailable' : 'Checking…'} action={{label: teams?.length ? 'Manage' : 'Create', run: teams?.length ? openProjectsScreen : () => requestNewProject(openProjectsScreen)}}/>
      <Step id="provider" done={ready} title="Model provider" detail={ready === null ? providers.phase === 'error' ? 'Unavailable' : 'Checking…' : ready ? 'Ready for new chats' : 'Connect a provider to start chatting.'} action={{label: ready ? 'Manage' : 'Connect', run: () => openAppSettings('providers')}}/>
      <Step id="access" done={shared} title="Workspace access" detail={shared === null ? projects.error ? 'Unavailable' : 'Checking…' : shared ? 'Shared with active teammates' : 'Give a teammate access.'} action={{label: 'Manage', run: () => document.getElementById('team-project-access')?.focus()}}/>
      <Step id="memory" done={memory === null ? null : Boolean(memory)} title="Organisation memory" detail={memory === null ? 'Checking…' : memory || 'Unavailable'} action={{ label: 'Review', run: () => openAppSettings('memory') }}/>
    </ol>
    <div className="preference-group">
      <div className="preference-row"><span className="preference-copy"><strong>Personal agents</strong><span>Let people keep a private agent. Off by default.</span></span><span className="preference-control">{toggle('Personal agents', policy?.personalAgents === true, 'personalAgents')}</span></div>
      <div className="preference-row"><span className="preference-copy"><strong>Model controls for employees</strong><span>Employees use the default model unless this is on.</span></span><span className="preference-control">{toggle('Show model controls to employees', policy?.showModelControls === true, 'showModelControls')}</span></div>
    </div>
    {loaded && !policy && <p className="project-edit-hint ws-settings-hint">Team controls are not available on this server yet.</p>}
    {policy && !policy.canManage && <p className="project-edit-hint ws-settings-hint">Only team managers can change these.</p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
  </section>;
}
