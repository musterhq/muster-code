// #1262: typing and streaming in a long chat against an empty chat, with the whole app and its real stylesheet in real Chrome (MUS-SPEC-20-1262A to 1262E).
import {browserSuite} from '../scripts/browser-suite.mjs';
await browserSuite('long-chat-layout-1262', {viewport: {width: 1320, height: 800}, theme: 'dark', deadlineMs: 120_000});
