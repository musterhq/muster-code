// Runs the pip-drag-1315 browser suite: trusted mouse and key input in headless Chrome while several apps send frames (MUS-SPEC-09-1315A to 1315D).
import {browserSuite} from '../scripts/browser-suite.mjs';
await browserSuite('pip-drag-1315', {input: true, viewport: {width: 1320, height: 800}, deadlineMs: 120_000});
