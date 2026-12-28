import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ManagedTasks} from './ManagedTasks';
import {RefreshCw} from 'lucide-react';
import {BoardTicket} from '../renderer/components/BoardTicket';
import type {Result} from '../main/enterprise/session';
import './ProjectBoard.css';

type Props = {workspace: string; name: string; focus?: string; boardScope?: string; discuss?:(id:string)=>void};
type Tasks = Result['rows'];
const statuses = ['Planned', 'In Progress', 'Waiting on Customer', 'Ready for Test', 'Done', 'Cancelled'];

// A workspace switch must discard expanded cards, in-flight results and the previous access decision.
export function FlowProject(props: Props) {
  return <ImplementationBoard key={props.workspace} {...props}/>;
}

function ImplementationBoard({workspace, name,focus,boardScope,discuss}: Props) {
  const [tasks, setTasks] = useState<Tasks | null>();
  const [kanban, setKanban] = useState(false);
  const generation = useRef(0);
  const load = useCallback(async () => {
    const current = ++generation.current;
    setTasks(undefined);
    try {
      const result = await window.entry.run('implementationTasks', {workspace}) as Result;
      if (current === generation.current) setTasks(result.rows);
    } catch {
      if (current === generation.current) setTasks(null);
    }
  }, [workspace]);

  useEffect(() => {
    void load();
    const refresh = () => { if (document.visibilityState === 'visible') void load(); };
    window.addEventListener('focus', refresh);
    return () => {
      generation.current++;
      window.removeEventListener('focus', refresh);
    };
  }, [load]);

  useEffect(()=>{
    if (focus&&tasks?.some(t=>t.id===focus)) document.querySelector('.managed-board details[open]')?.scrollIntoView?.({block:'center'});
  },[focus,tasks]);
  const groups = new Map<string, Tasks>();
  let done = 0;
  for (const task of tasks ?? []) {
    const group = kanban ? task.status || 'Unspecified' : task.milestone || 'No milestone';
    if (!groups.has(group)) groups.set(group, []);
    groups.get(group)!.push(task);
    if (task.status === 'Done') done++;
  }
  if (kanban) for(const state of statuses) if (!groups.has(state)) groups.set(state, []);
  const lanes = [...groups.keys()];
  if (kanban) {
    const rank = (status: string) => statuses.includes(status) ? statuses.indexOf(status) : statuses.length;
    lanes.sort((a,b) => rank(a) - rank(b));
  }
  if (boardScope && tasks) return <ManagedTasks key={boardScope} scope={boardScope} name={name} tasks={tasks} focus={focus} discuss={discuss} refresh={load}/>;
  return (
    <section className="managed-board hw-board" aria-label="Implementation tasks" aria-busy={tasks === undefined}>
      <div className="project-overview">
        <div>
          <small>Implementor · Read only</small>
          <h2>{name}</h2>
          {tasks && <p>{tasks.length ? `${done} of ${tasks.length} tasks completed` : 'No visible tasks yet.'}</p>}
        </div>
        <div className="project-actions">
          {tasks && <div className="board-layout" role="group" aria-label="Group tickets">
            <button type="button" aria-pressed={!kanban} onClick={() => setKanban(false)}>Milestones</button>
            <button type="button" aria-pressed={kanban} onClick={() => setKanban(true)}>Kanban</button>
          </div>}
          {tasks !== null && <button type="button" aria-label="Refresh implementation tasks"
            title="Refresh implementation tasks" disabled={tasks === undefined} onClick={() => void load()}>
            <RefreshCw aria-hidden/>
          </button>}
        </div>
      </div>
      {tasks === undefined && <p role="status">Loading tasks…</p>}
      {tasks === null && <div className="project-actions">
        <p role="alert">Couldn’t load tasks. Check your connection and project access.</p>
        <button type="button" onClick={() => void load()}>Retry</button>
      </div>}
      {tasks && <div className={kanban ? 'board-lanes' : 'board-stages'}>
        {lanes.map(group => (
          <section key={group} className="hw-stage" data-lane={kanban ? group : undefined}>
            <h3>{group}{kanban && <span>{groups.get(group)!.length}</span>}</h3>
            {!groups.get(group)?.length && <p className="lane-empty">No tasks</p>}
            <ul className="hw-tickets">
              {groups.get(group)!.map(task => (
                <BoardTicket key={task.id} expanded={task.id===focus} state={task.status} code={task.id} title={task.title} owner={task.owner}
                  status={!kanban && task.status ? <span className="ticket-status">{task.status}</span> : null}>
                  {task.kind && <p>{task.kind}</p>}
                  {kanban && task.milestone && <p>Milestone · {task.milestone}</p>}
                  {task.requirement && <p>Requirement · {task.requirement}</p>}
                  {task.start && <p>Start · {task.start}</p>}
                  {task.due && <p>Due · {task.due}{task.overdue === '1' && <strong> · Overdue</strong>}</p>}
                </BoardTicket>
              ))}
            </ul>
          </section>
        ))}
      </div>}
    </section>
  );
}
