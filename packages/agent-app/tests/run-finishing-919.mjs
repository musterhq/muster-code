// Runs the finishing-919 browser suite in light, OS reduced-motion dark, and in-app reduced-motion configurations (MUS-SPEC-15-919A to 919D).
import {browserSuite} from '../scripts/browser-suite.mjs';
await browserSuite('finishing-919');
await browserSuite('finishing-919', {reduce: true, theme: 'dark'});
await browserSuite('finishing-919', {extra: {appMotion: 'reduce'}});
