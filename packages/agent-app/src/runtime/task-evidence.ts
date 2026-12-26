/** Adapted from Microsoft Agensh core/board-service/verifier.py (MIT, see THIRD-PARTY-NOTICES.md).
 * A human assertion is not a test receipt. Block obvious contradictory reports without
 * interpreting arbitrary prose as a successful tool result. */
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
];

export function assertConsistentEvidence(notes: string, tests: boolean) {
  const text = notes.toLowerCase().replaceAll('’', "'").replace(/\s+/g, ' ').trim();
  const unconfirmed = placeholders.some(p => text.startsWith(p) && !/[a-z]/.test(text.charAt(p.length)));
  const negated = /(?:\b(?:not|never|cannot|fail(?:s|ed)? to)|n't)(?: [\w-]+)? (?:pass(?:ed|es)?|verified|confirmed|succeed(?:ed)?)\b/.test(text);
  const zero = /\b(?:0|zero|no|none)(?: (?:tests?|cases?|checks?))? (?:pass(?:ed|es)?|ran|executed)\b/.test(text);
  // "4 failed to arrive" is what a goods-in count found; "4 failed to compile" is a broken check.
  const failure = /\b(?:[1-9]\d* (?:failed(?! to (?!(?:run|start|build|compile|load|execute|complete|finish)\b))|failures?|errors?)|(?:tests?|checks?|suite) (?:failed|cancelled|canceled|timed out|aborted)|exit(?: code| status)?[:= ]+[-+]?[1-9]\d*)\b/.test(text);
  const failedRun = tests && /^(?:failed|aborted|timed out|cancelled|canceled|skipped|error)\b/.test(text);
  if (unconfirmed || negated || zero || failure || failedRun) {
    throw new Error('Verification needs successful evidence. Record the latest result before continuing.');
  }
}
