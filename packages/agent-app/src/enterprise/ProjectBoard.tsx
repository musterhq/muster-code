import React from 'react';
import { BoardTicket } from '../renderer/components/BoardTicket';
import { stagesOf } from '../shared/project-stages';
import { ProjectRun, type RunAgent } from './ProjectRun';
import { roomTime } from './WorkspaceRoom';
import './ProjectBoard.css';

type Row = Record<string, string>;
function list(value: string): string[] {
  try {
    const result: unknown = JSON.parse(value);
    if (Array.isArray(result) && result.every((item) => typeof item === 'string')) return result;
  } catch { /* A missing optional field has no choices. */ }
  return [];
}

export function followUp(project: Row, task: Row) {
  return `Follow-up on ${project.id} task ${task.id}: `;
}

export function ProjectBoard({ rows, startOnBoard=false, busy, team, agent, change, open, follow, run }: {
  rows: Row[]; startOnBoard?:boolean;
  run?: { workspace: string; project?:string; agent?: RunAgent; open?: (conversation: string) => void };
  busy: boolean;
  open?: (args: Row) => void;
  follow?: (text: string) => void;
  team?: () => void;
  agent?: () => void;
  change: (args: Row) => void;
}) {
  const [project, ...tasks] = rows;
  const items = tasks.map((task) => ({ id: task.id, dependencies: list(task.dependencies), task }));
  const [layout, setLayout] = React.useState<'Stages' | 'Kanban'>(startOnBoard?'Kanban':'Stages');
  const kanban = layout === 'Kanban' && !project.focus;
  const levels = stagesOf(items);
  const stages = [...new Set(levels.values())].sort((a, b) => a - b);
  const statuses = new Set(tasks.map((task) => task.status || 'Unspecified'));
  const lanes = ['Open', 'Working', ...[...statuses].filter((s) => !['Open', 'Working', 'Completed'].includes(s)), 'Completed'];
  const groups = kanban
    ? lanes.map((name) => ({ name, cards: items.filter(({ task }) => (task.status || 'Unspecified') === name) }))
    : stages.map((level) => ({ name: `Stage ${level}`, cards: items.filter(({ id }) => levels.get(id) === level) }));
  const done = tasks.filter((task) => task.status === 'Completed').length;
  return <section className="managed-board hw-board" aria-label="Tickets">
    <div className="project-overview">
      <div>
        <small>{project.id}</small>
        <h2>{project.title}</h2>
        <p>{tasks.length ? `${done} of ${tasks.length} tasks completed` : 'No visible tasks yet.'}</p>
      </div>
      <div className="project-actions">
        {!project.focus && !startOnBoard && <div className="board-layout" role="group" aria-label="Group tickets">
          {(['Stages', 'Kanban'] as const).map((name) => (
            <button key={name} type="button" aria-pressed={layout === name} onClick={() => setLayout(name)}>{name}</button>
          ))}
        </div>}
        {team && <button disabled={busy} onClick={team}>Team chat</button>}
        {agent && <button disabled={busy} onClick={agent}>New private chat</button>}
      </div>
    </div>
    {project.notice && <p role="status">{project.notice}</p>}
    {project.truncated === '1' && <p role="status">Showing the 100 most recently updated tasks and their visible dependencies.</p>}
    {open && (project.focus || (project.start && project.start !== '0') || project.next) && <div className="project-actions">
      {(project.focus || (project.start && project.start !== '0')) && <button disabled={busy} onClick={() => open({})}>All tasks</button>}
      {!project.focus && Number(project.start) >= 100 && <button disabled={busy} onClick={() => open({ start: String(Number(project.start) - 100) })}>Previous 100</button>}
      {!project.focus && project.next && <button disabled={busy} onClick={() => open({ start: project.next })}>Next 100</button>}
    </div>}
    <div className={kanban ? 'board-lanes' : 'board-stages'}>
    {groups.map(({ name, cards }) => <section key={name} className="hw-stage" data-lane={kanban ? name : undefined}>
      <h3>{name}{kanban && <span>{cards.length}</span>}</h3>
      {kanban && !cards.length && <p className="lane-empty">No tasks</p>}
      <ul className="hw-tickets">
        {cards.map(({ id, dependencies, task }) => (
          <BoardTicket key={id} state={task.status} title={task.title} code={id} owner={task.owner}
            expanded={!!project.focus && project.focus === id}
            status={kanban ? null : <span className="ticket-status">{task.status}</span>}>
            {run && project.focus === id && <ProjectRun key={`${run.workspace}:${id}`} workspace={run.workspace} project={run.project} task={id} agent={run.agent} open={run.open} />}
            {task.description && <p>{task.description}</p>}
            {dependencies.length > 0 && <p>Depends on {dependencies.join(', ')}</p>}
            {task.due && <p>Due {task.due}</p>}
            {(open || follow) && <div className="project-actions">
              {open && project.focus !== id && <button disabled={busy} onClick={() => open({ task: id })}>Open task</button>}
              {follow && <button disabled={busy} onClick={() => follow(followUp(project, task))}>Follow up in team chat</button>}
            </div>}
            {task.editable === '1' ? (
              <form className="project-actions" key={task.base} onSubmit={(event) => {
                event.preventDefault();
                const priority = new FormData(event.currentTarget).get('priority');
                if (typeof priority === 'string' && priority && priority !== task.priority)
                  change({ task: id, base: task.base, priority });
              }}>
                <label>Priority <select name="priority" disabled={busy} defaultValue={task.priority}>
                  {list(task.priorities).map((value) => <option key={value}>{value}</option>)}
                </select></label>
                <button disabled={busy}>Save priority</button>
              </form>
            ) : task.priority && <p>Priority · {task.priority}</p>}
            {task.evidence && <div><strong>Recent task comments</strong><p>{task.evidence}</p></div>}
            <small>Updated <time dateTime={task.base} title={task.base}>{roomTime(task.base)}</time></small>
          </BoardTicket>
        ))}
      </ul>
    </section>)}
    </div>
  </section>;
}
