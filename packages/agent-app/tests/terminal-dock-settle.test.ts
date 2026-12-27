import test from 'node:test';
import assert from 'node:assert/strict';
import {SETTLE_LIMIT,needsSettle} from '../src/renderer/processSummary.ts';

// The bottom terminal re-renders to match the live layout. If the layout can never give it the wanted height (a short
// window, a pane covering the chat), it must stop re-rendering instead of looping until React gives up.
// Spec: MUS-SPEC-10-1246A (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1246a)
test('the bottom terminal stops re-rendering when the layout cannot give it the height it wants',()=>{
  assert.equal(needsSettle(260,260,0),false,'already the wanted height');
  assert.equal(needsSettle(260,261,0),false,'one pixel of rounding is not worth a render');
  assert.equal(needsSettle(424,160,0),true,'first mismatch: render once with the live layout');
  assert.equal(needsSettle(424,160,SETTLE_LIMIT-1),true);
  assert.equal(needsSettle(424,160,SETTLE_LIMIT),false,'still short after several renders: stop');
  assert.equal(needsSettle(Number.NaN,160,0),false,'no layout yet (not measured) never renders');
  assert.equal(needsSettle(260,Number.NaN,0),false);
  // A layout that never gives the wanted height, or flips between two heights, costs at most SETTLE_LIMIT renders.
  for(const live of [[160,160,160,160,160,160],[424,160,424,160,424,160]]){
    let streak=0,renders=0;
    for(const got of live){const again=needsSettle(300,got,streak);streak=again?streak+1:0;if(!again)break;renders++;}
    assert.equal(renders,SETTLE_LIMIT);
  }
  // Once the layout reaches the wanted height the count starts over.
  let streak=2;const again=needsSettle(300,300,streak);streak=again?streak+1:0;assert.equal(streak,0);
});
