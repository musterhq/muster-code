// Runs the Fast composer suite against the real stylesheet in real Chrome: chosen in the app's smallest window (760x480), paused for credits in a roomy dark window, off, and a narrow composer (MUS-SPEC-01-920A).
import {browserSuite} from '../scripts/browser-suite.mjs';
await browserSuite('fast-920', {viewport: {width: 760, height: 480}, extra: {state: 'on'}});
await browserSuite('fast-920', {viewport: {width: 1320, height: 800}, theme: 'dark', extra: {state: 'paused'}});
await browserSuite('fast-920', {viewport: {width: 760, height: 480}, extra: {state: 'off'}});
await browserSuite('fast-920', {viewport: {width: 760, height: 480}, extra: {state: 'on', w: '420'}});
