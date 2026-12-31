// Runs the existing-ui-1265 browser suite (MUS-SPEC-01-1265B, MUS-SPEC-08-1265A) in the dark and the light theme.
import {browserSuite} from '../scripts/browser-suite.mjs';
await browserSuite('existing-ui-1265', {theme: 'dark', viewport: {width: 1000, height: 1400}});
await browserSuite('existing-ui-1265', {theme: 'light', viewport: {width: 1000, height: 1400}});
