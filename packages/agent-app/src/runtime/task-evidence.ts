/** Adapted from Microsoft Agensh core/board-service/verifier.py (MIT, see THIRD-PARTY-NOTICES.md).
 * A human assertion is not a test receipt. Block obvious contradictory reports without
 * interpreting arbitrary prose as a successful tool result.
 * The same rules live in the Frappe app (project_worker.unverified). Both must pass the shared cases in
 * integrations/frappe/muster_enterprise/tests/fixtures/evidence_vectors.json. */
const placeholders = [
    "tbd",
    "pending",
    "not verified",
    "unverified",
    "should work",
    "should pass",
    "looks right",
    "looks correct",
    "seems to work",
    "to be verified",
    "will verify",
    "n/a",
    "not tested",
    "not run",
];

const normal = (text: string) => text.toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ').trim();
const placeholder = (text: string) => placeholders.some(p => text.startsWith(p) && !/[a-z]/.test(text.charAt(p.length)));

/** True when the text cannot count as evidence of a successful result. `tests`: the text is a test run's result. */
export function unverifiedEvidence(notes: string, tests: boolean) {
  const text = normal(notes);
  if (!text || placeholder(text)) return true;
  const negated = /(?:\b(?:not|never|cannot|fail(?:s|ed)? to)|n't)(?: [\w-]+)? (?:pass(?:ed|es)?|verified|confirmed|succeed(?:ed)?)\b/.test(text);
  const zero = /\b(?:0|zero|no|none)(?: (?:tests?|cases?|checks?))? (?:pass(?:ed|es)?|ran|executed)\b/.test(text);
  // "4 failed to arrive" is what a goods-in count found; "4 failed to compile" is a broken check.
  const failure = /\b(?:[1-9]\d* (?:failed(?! to (?!(?:run|start|build|compile|load|execute|complete|finish)\b))|failures?|errors?)|(?:tests?|checks?|suite) (?:failed|cancelled|canceled|timed out|aborted)|exit(?: code| status)?[:= ]+[-+]?[1-9]\d*)\b/.test(text);
  const failedRun = tests && /^(?:failed|aborted|timed out|cancelled|canceled|skipped|error)\b/.test(text);
  if (negated || zero || failure || failedRun) return true;
  // An "Evidence:" line that is empty or a placeholder is not evidence, whatever the rest says.
  return notes.split(/\r?\n/).some(line => {
    const at = line.indexOf(':');
    if (at < 0 || line.slice(0, at).replace(/^[ \-*#\t]+|[ \-*#\t]+$/g, '').toLowerCase() !== 'evidence') return false;
    const value = normal(line.slice(at + 1).replace(/^[ *\t]+|[ *\t]+$/g, ''));
    return !value || placeholder(value);
  });
}

export function assertConsistentEvidence(notes: string, tests: boolean) {
  if (unverifiedEvidence(notes, tests)) {
    throw new Error('Verification needs successful evidence. Record the latest result before continuing.');
  }
}
