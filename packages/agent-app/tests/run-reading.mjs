import {browserSuite} from '../scripts/browser-suite.mjs';
for (const theme of ['light','dark']) {
  await browserSuite('reading', {theme, reduce: theme === 'dark'});
}
