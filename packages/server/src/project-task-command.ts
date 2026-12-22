import { PolicyError } from './policy.ts';
import { randomUUID } from 'node:crypto';
import type { RuntimeHost } from './runtime-host.ts';
import type { HostedTasks } from './store/hosted-tasks.ts';
import type { Principal } from './auth/accounts.ts';
import type { ProjectWorkState } from '../../agent-app/src/shared/domains/projects-protocol.ts';

// Called only after the RPC role, project and team policy checks. Never opt an
// existing project in: the runtime still owns synchronous execution and imports.
export async function projectTaskCommand(store: HostedTasks | undefined, runtime: RuntimeHost, principal: Principal, name: string, raw: unknown) {
  const input = (raw ?? {}) as Record<string, unknown>;
  // Never forward a lease operation to the desktop dispatcher, even for a stale project ID.
  if (name === 'project.tasks.dispatch' && input.action !== undefined &&
      (!store || typeof input.projectId !== 'string' || !await store.owns(input.projectId)))
    throw new PolicyError('Unsupported lease operation.',409,'unsupported');
  if (name === 'project.create' && input.taskStorage === 'postgres') {
    if (!store) throw new PolicyError('PostgreSQL is not configured.',409,'unsupported');
    const id = randomUUID();
    const { taskStorage: _, ...options } = input;
    await store.reserve(id, principal.user.id);
    const project = await runtime.createReservedProject(id, options);
    if (project.id !== id) throw new PolicyError('Project reservation mismatch.',503,'task-storage');
    await store.enroll(id);
    return project;
  }
  // The desktop's review commands read the desktop runtime's own database. For a hosted ticket they are answered from the hosted history.
  if (store && /^(project\.gov\.(task|summary)|paperclip\.task|project\.tasks\.decide)$/.test(name)) {
    if (typeof input.projectId !== 'string' || !await store.owns(input.projectId)) return runtime.invoke(name, raw);
    if (!(await runtime.snapshot(true)).projects.some(p => p.id === input.projectId))
      throw new PolicyError('Project not found.',404,'not-found');
    return store.review(input.projectId,principal,name,input);
  }
  // Lifecycle commands: the desktop runtime owns the project row, the hosted store owns its tickets and its workers.
  if (store && /^project\.(preview|delete|archive|restore)$/.test(name)) {
    const id = input.id;
    if (typeof id === 'string' && await store.owns(id)) {
      // Deleting would drop the project while its tickets, history and worker scope stay behind in PostgreSQL.
      if (name === 'project.delete') throw new PolicyError('Deleting a project whose tickets are stored in PostgreSQL is not supported yet. Archive it instead.',409,'unsupported');
      if (name === 'project.preview') {
        const base = await runtime.invoke(name, raw) as { tasks: unknown };
        return { ...base, tasks: await store.impact(id, principal) };
      }
      const result = await runtime.invoke(name, raw);
      await store.setPaused(id, name === 'project.archive');
      return result;
    }
    return runtime.invoke(name, raw);
  }
  if (!store || !/^(project\.(tasks\.|activity\.|work$|stats$|preview$|events$|export$|handoff\.|coordinator\.|team\.launch$)|org\.import\.apply$)/.test(name))
    return runtime.invoke(name, raw);
  const projectId = name === 'project.preview' ? input.id : input.projectId;
  if (typeof projectId !== 'string' || !await store.owns(projectId)) return runtime.invoke(name, raw);
  if (!(await runtime.snapshot(true)).projects.some(p => p.id === projectId))
    throw new PolicyError('Project not found.',404,'not-found');
  const result = await store.run(projectId,principal,name,input);
  if (name !== 'project.work') return result;
  const base = await runtime.invoke(name, raw) as ProjectWorkState;
  if (base.tasks.items.length || base.tasks.truncated) throw new PolicyError('Conflicting runtime tasks.',409,'conflict');
  // The runtime event cursor does not cover SQL revisions.
  const { eventSeq: _, ...work } = base;
  const { tasks, activity, dispatching } = result as Pick<ProjectWorkState,'tasks'|'activity'|'dispatching'>;
  const items = [...activity.items,...base.activity.items].sort((a,b) => b.createdAt.localeCompare(a.createdAt));
  const limit = Number(input.activityLimit ?? 100);
  return { ...work, tasks, dispatching, activity: { items:items.slice(0,limit), truncated:items.length > limit || activity.truncated || base.activity.truncated } };
}
