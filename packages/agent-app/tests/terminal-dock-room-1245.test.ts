import assert from 'node:assert/strict';
import {test} from 'node:test';
import {dockMaxHeight,DOCK_MIN,DOCK_KEEP,TIMELINE_KEEP} from '../src/renderer/processSummary.ts';

// Spec: MUS-SPEC-10-1245A (docs/spec/clauses/10-terminal-and-processes.md#mus-spec-10-1245a)
test('the bottom terminal never takes the room the conversation needs, however short the window',()=>{
  // A tall window keeps the old 70% ceiling.
  assert.equal(dockMaxHeight(1600),1120);
  // An 840px-high window used to allow 588px and left the timeline about 136px: now the conversation keeps DOCK_KEEP.
  assert.equal(dockMaxHeight(840),840-DOCK_KEEP);
  assert.ok(840-dockMaxHeight(840)>=DOCK_KEEP,'the timeline, header and composer keep their room');
  // A very short window still lets the terminal be usable, never below its minimum.
  assert.equal(dockMaxHeight(400),DOCK_MIN);
  assert.equal(dockMaxHeight(Number.NaN),Math.max(DOCK_MIN,Math.min(Math.round(800*0.7),800-DOCK_KEEP)),'an unreadable window height falls back to 800');
  // Notices, setup cards or a tall composer above the timeline: the live room (terminal + timeline) decides, so the timeline keeps TIMELINE_KEEP.
  assert.equal(dockMaxHeight(1600,300+TIMELINE_KEEP+80),300+80,'room beats the window rule when the chrome above is tall');
  assert.equal(dockMaxHeight(840,260+37),DOCK_MIN,'a squeezed timeline lets the terminal shrink to its minimum, never grow');
  assert.equal(dockMaxHeight(840,undefined),840-DOCK_KEEP,'with no measurement the window rule stands');
});
