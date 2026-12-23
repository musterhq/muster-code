/** Why delegated work could not run, in words a person can act on. Shared by the task thread and the group chat reply. */
const MODEL_PROBLEM = /not allowed|not enabled|unknown model|model .* (not found|unavailable)|api key|sign-in|unauthori[sz]ed|\b40[13]\b/i;

/** The provider's reason without request plumbing: no url, no request id, one sentence-ended line. */
export function cleanReason(error: string): string {
  return error.replace(/,?\s*(url|request id):\s*\S+/gi, '').replace(/\s+/g, ' ').trim().replace(/[.\s]*$/, '.').slice(0, 600);
}

/** True when changing the agent's model or sign-in is the way out. */
export const isModelProblem = (error: string) => MODEL_PROBLEM.test(error);

/** `where` says what the person presses next: a task (Delegate › Start) or the group chat (message the agent again). */
export function failureAdvice(agent: string, error: string, where: 'task' | 'chat'): string {
  const retry = where === 'task' ? 'press Delegate › Start' : 'send the message again';
  return isModelProblem(error) ? `Set a model that works for ${agent} in the Roster (Runner and model), then ${retry}.`
    : where === 'task' ? 'Open the run chat to see what happened, then press Delegate › Start to try again.' : 'Open the run to see what happened, then send the message again.';
}

/** The reply an agent's group-chat turn gets when its run failed. With no recorded reason it keeps the older plain wording. */
export function failedReplyText(agent: string, error: string | null | undefined): string {
  const reason = error?.trim() ? cleanReason(error) : '';
  return reason ? `${agent} could not complete this request: ${reason} ${failureAdvice(agent, reason, 'chat')}`
    : 'I could not complete this request. Open the run to check what happened.';
}
