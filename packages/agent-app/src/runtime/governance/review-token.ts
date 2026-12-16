import {createHash} from 'node:crypto';
import type {TaskStageState,ExecutionPolicy} from '../../shared/domains/project-governance-protocol.ts';
import type {ProjectTaskRecord} from '../../shared/domains/projects-protocol.ts';

/** A revision marker, never a permission. The host still checks the current pairing before writing. */
export function ticketReviewToken(task:ProjectTaskRecord,stage:TaskStageState|null|undefined,policy:ExecutionPolicy|null|undefined){
  if(!stage||stage.taskId!==task.id||task.state!=='review'||!policy?.stages[stage.stage])return;
  if(stage.status!=='escalated'&&!(stage.status==='awaiting'&&stage.approver.kind==='user'))return;
  return createHash('sha256').update(JSON.stringify([
    task.projectId,task.id,task.revision,task.runChatId,stage.updatedAt,stage.kind,stage.stage,
    stage.round,stage.status,stage.history.length,stage.approver,policy
  ])).digest('hex');
}
