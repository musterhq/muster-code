import type {Folder} from '../../shared/protocol.ts';

// Only the worktree preparer can vouch for a source. Never accept an IPC-supplied
// source id, or permanently add the checkout to an agent's folder grants.
export interface PreparedTree {
  projectId:string;
  taskId:string;
  source: Pick<Folder,'id'|'path'>;
  target: Pick<Folder,'id'|'path'>;
}
const prepared = new WeakMap<object,PreparedTree>();
export function withPreparedTree<T extends object>(request:T, tree:PreparedTree):T {
  prepared.set(request,tree);
  return request;
}
export function takePreparedTree(request:object):PreparedTree|undefined {
  const tree=prepared.get(request);
  prepared.delete(request);
  return tree;
}
