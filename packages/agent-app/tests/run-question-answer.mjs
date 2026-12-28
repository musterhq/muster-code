import {browserSuite} from '../scripts/browser-suite.mjs';
for (const theme of ['light','dark']) await browserSuite('question-answer',{theme,viewport:{width:820,height:620}});
