import assert from 'node:assert/strict';
import {test} from 'node:test';
import {summaryTopFor} from '../src/renderer/components/summaryTop.ts';

// Spec: MUS-SPEC-08-1245A (docs/spec/clauses/08-git-changes-and-review.md#mus-spec-08-1245a)
test('the summary card sits below a notice between the header and the transcript, not on its text',()=>{
  // Header ends at 44 in a pane that starts at 0: the card is a 10px gap below it.
  assert.equal(summaryTopFor(0,44,[]),54);
  // A "Stopped" notice from 44 to 74 pushes the card to 84.
  assert.equal(summaryTopFor(0,44,[74]),84);
  // The tallest of several notices wins, and a pane that starts lower is measured from its own top.
  assert.equal(summaryTopFor(30,74,[104,134]),114);
  // Nothing measurable above the header changes nothing.
  assert.equal(summaryTopFor(0,44,[Number.NaN]),54);
  assert.equal(summaryTopFor(100,44,[]),10);
});
