import type {TimelineItem} from '../shared/protocol';
import {classifyTool} from './components/toolPresentation';

/** The Summary card's Sources: every file the chat read or edited, most recent first. */
export function sourceList(items: readonly TimelineItem[]): {path: string; action: 'Read' | 'Edited'}[] {
  const latest = new Map<string, {path: string; action: 'Read' | 'Edited'}>();
  for (const item of items) {
    if (item.kind !== 'tool' || item.status === 'failed' || item.status === 'cancelled' || item.status === 'interrupted') continue;
    const presentation = classifyTool(item.data);
    if (presentation.kind !== 'read' && presentation.kind !== 'edit') continue;
    for (const path of presentation.paths ?? [presentation.subject]) if (path) {
      latest.delete(path);
      latest.set(path, {path, action: presentation.kind === 'read' ? 'Read' : 'Edited'});
    }
  }
  return [...latest.values()].reverse();
}

/** The Summary card's "now" line while a run works: the latest tool row ("Editing src/app.ts"). */
export function latestToolAction(items: readonly TimelineItem[]): string | undefined {
  for (let i = items.length - 1; i >= 0; i--) {
    const item = items[i]!;
    if (item.kind !== 'tool') continue;
    const p = classifyTool(item.data);
    return [item.status === 'running' ? p.runningVerb : p.verb, p.subject].filter(Boolean).join(' ') || item.text;
  }
  return undefined;
}
