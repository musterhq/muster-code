import {browserSuite} from '../scripts/browser-suite.mjs';
for (const theme of ["light","dark"]) await browserSuite("question-answer",{theme,viewport:{width:820,height:620}});
await browserSuite("question-answer",{theme:"dark",reduce:true,viewport:{width:390,height:740}});
