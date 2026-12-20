import { PolicyError } from './policy.ts';
import type { RuntimeHost } from './runtime-host.ts';
import type { HostedTasks } from './store/hosted-tasks.ts';
import type { ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// Called only after the RPC role, project and team policy checks. Never opt an
// existing project in: the runtime still owns synchronous execution and imports.
export async function projectTaskCommand(store: HostedTasks | undefined, runtime: RuntimeHost, actor: string, name: string, raw: unknown) {
  const input = (raw ?? {}) as Record<string, unknown>;
  if (name === 'project.create' && input.taskStorage === 'postgres') {
    if (!store) throw new PolicyError('PostgreSQL is not configured.',409,'unsupported');
    const { taskStorage: _, ...options } = input;
    const project = await runtime.invoke(name, options) as {id:string};
    await store.enroll(project.id);
    return project;
  }
  if (!store || !/^(project\.(tasks\.|activity\.|work$|stats$|preview$|events$|export$|handoff\.|coordinator\.|team\.launch$)|org\.import\.apply$)/.test(name))
    return runtime.invoke(name, raw);
  const projectId = name === 'project.preview' ? input.id : input.projectId;
  if (typeof projectId !== 'string' || !await store.owns(projectId)) return runtime.invoke(name, raw);
  if (!(await runtime.snapshot(true)).projects.some(p => p.id === projectId))
    throw new PolicyError('Project not found.',404,'not-found');
  const result = await store.run(projectId,actor,name,input);
  if (name !== 'project.work') return result;
  const base = await runtime.invoke(name, raw) as ProjectWorkState;
  if (base.tasks.items.length || base.tasks.truncated) throw new PolicyError('Conflicting runtime tasks.',409,'conflict');
  // The runtime event cursor does not cover SQL revisions.
  const { eventSeq: _, ...work } = base;
  const { tasks, activity } = result as Pick<ProjectWorkState,'tasks'|'activity'>;
  const items = [...activity.items,...base.activity.items].sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const limit = Number(input.activityLimit ?? 100);
  return { ...work, tasks, activity: { items:items.slice(0,limit), truncated:items.length > limit || activity.truncated || base.activity.truncated } };
}
