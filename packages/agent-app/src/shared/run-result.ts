/**
 * Reading a ticket's evidence, the same way on the server, the desktop, the web and the phone.
 * A worker hands in whatever its run ended with, so a run that broke (no credit left, a rate limit, a time limit, a sandbox that would not start)
 * reaches Review like any other. These are the words the worker writes for that, and nothing else may be read as a result.
 */

/** Written by the server when a reviewer sends a ticket back. Everything before the last one is history. */
export const CHANGES_MARKER = 'Changes requested:';
/** The evidence that is still current: what was handed in after the last time the ticket was sent back. */
export const currentEvidence = (evidence: readonly string[]): string[] => evidence.slice(evidence.findLastIndex(e => e.startsWith(CHANGES_MARKER)) + 1);

/** What goes on the ticket when a person asks for another attempt at a run that broke and adds nothing of their own. */
export const RETRY_NOTE = 'The run did not finish. Try again.';

/** What an approval says when other tickets report something else: this ticket's value stands, one line per value, with the person's reason. */
export const resolutionNote = (conflicts: readonly {source: string; key: string; value: string}[], why: string): string =>
  conflicts.map(c => `Resolution: ${c.source} | ${c.key} = ${c.value} because ${why.trim().replace(/\s+/g, ' ')}`).join('\n');

const FAILED = /^(?:Execution (?:failed|refused):\s*(\S[\s\S]*)|(Aborted\.)\s*)$/;
/** Why the run behind the current evidence did not finish, in the worker's own words and as a full sentence; null when it finished. */
export function runFailure(evidence: readonly string[]): string | null {
  for (const entry of currentEvidence(evidence)) {
    const m = FAILED.exec(entry.trim());
    if (!m) continue;
    const why = (m[1] ?? 'It was stopped before it finished.').replace(/\s+/g, ' ').trim().slice(0, 299);
    return /[.!?…]$/.test(why) ? why : `${why}.`;
  }
  return null;
}
