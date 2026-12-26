import React from 'react';
import { BoardTicket } from '../renderer/components/BoardTicket';
import { stagesOf } from '../shared/project-stages';
import './ProjectBoard.css';

type Row = Record<string, string>;
function list(value: string): string[] {
  try {
    const result: unknown = JSON.parse(value);
    if (Array.isArray(result) && result.every((item) => typeof item === 'string')) return result;
  } catch { /* A missing optional field has no choices. */ }
  return [];
}

export function ProjectBoard({ rows, busy, team, agent, change }: {
  rows: Row[];
  busy: boolean;
  team?: () => void;
  agent?: () => void;
  change: (args: Row) => void;
}) {
  const [project, ...tasks] = rows;
  const items = tasks.map((task) => ({ id: task.id, dependencies: list(task.dependencies), task }));
  const levels = stagesOf(items);
  const stages = [...new Set(levels.values())].sort((a, b) => a - b);
  const done = tasks.filter((task) => task.status === 'Completed').length;
  return <section className="managed-board hw-board" aria-label="Tickets">
    <div className="project-overview">
      <div>
        <small>{project.id}</small>
        <h2>{project.title}</h2>
        <p>{tasks.length ? `${done} of ${tasks.length} tasks completed` : 'No visible tasks yet.'}</p>
      </div>
      <div className="project-actions">
        {team && <button disabled={busy} onClick={team}>Team chat</button>}
        {agent && <button disabled={busy} onClick={agent}>New private chat</button>}
      </div>
    </div>
    {project.notice && <p role="status">{project.notice}</p>}
    {project.truncated === '1' && <p role="status">Showing the 100 most recently updated tasks and their visible dependencies.</p>}
    {stages.map((level) => <section key={level} className="hw-stage">
      <h3>Stage {level}</h3>
      <ul className="hw-tickets">
        {items.filter(({ id }) => levels.get(id) === level).map(({ id, dependencies, task }) => (
          <BoardTicket key={id} state={task.status} title={task.title} code={id} owner={task.owner}
            status={<span className="ticket-status">{task.status}</span>}>
            {task.description && <p>{task.description}</p>}
            {dependencies.length > 0 && <p>Depends on {dependencies.join(', ')}</p>}
            {task.due && <p>Due {task.due}</p>}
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
            <small>Updated {task.base}</small>
          </BoardTicket>
        ))}
      </ul>
    </section>)}
  </section>;
}
