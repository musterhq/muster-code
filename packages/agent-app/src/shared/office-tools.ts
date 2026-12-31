/**
 * The muster_office server's name, tool names and the tool sentence of its turn note, shared by the runtime (the
 * server, the office domain) and shared/tool-packs.ts. #1247: a chat with no office file or request in play reaches
 * these tools through the office_tool proxy instead of carrying their schemas on every request.
 */
import { proxyHow } from './computer-use.ts';

export const OFFICE_MCP = 'muster_office';
export const OFFICE_PROXY_TOOL = 'office_tool';
export const OFFICE_TOOLS = ['office_setup', 'office_render', 'office_verify'] as const;

const officeToolsSentence = (name: (tool: string) => string) => `Call ${name('office_setup')} once before writing a script (it answers with the command that runs scripts with docx, exceljs, pptxgenjs, pdf-lib, jszip and pdfjs-dist importable), ${name('office_render')} to turn a file into page images you look at before you reply, and ${name('office_verify')} on every .docx or .xlsx you saved before you say it is done.`;
/** The tool sentence when the server lists every office tool. */
export const OFFICE_TOOLS_NOTE = officeToolsSentence(tool => `${OFFICE_MCP} ${tool}`);
/** The same sentence when the server lists only its proxy tool (see shared/tool-packs.ts). */
export const LAZY_OFFICE_TOOLS_NOTE = `${proxyHow(OFFICE_MCP, OFFICE_PROXY_TOOL, OFFICE_TOOLS)} ${officeToolsSentence(tool => `${OFFICE_PROXY_TOOL} "${tool}"`)}`;

/** #1247: a message that names an office file or asks for one, so its turn gets every office tool. Words that also
 *  mean something else ("word", "presentation layer", "excel at") only count next to a document word. */
const OFFICE_FILE = /\.(?:docx?|xlsx?|xlsm|pptx?|pdf|odt|ods|odp)\b/i;
const OFFICE_WORDS = /\b(?:docx|xlsx|pptx|pdfs?|spreadsheets?|workbooks?|powerpoints?|slide\s*decks?|slides|(?:word|excel)\s+(?:docs?|documents?|files?|sheets?|tables?|reports?)|excel(?!\s+(?:at|in)\b)|(?:a|the|my|this|that)\s+presentation(?!\s+(?:layers?|logic|components?|tiers?|models?)\b))\b/i;
export function requestsOfficeFiles(text: string): boolean {
  return OFFICE_FILE.test(text) || OFFICE_WORDS.test(text);
}
