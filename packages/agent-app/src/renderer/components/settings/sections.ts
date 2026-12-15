import type {SettingsSection} from '../../store';
import {isWebHost} from '../../webHost.ts';
import { device } from '../../../shared/device-noun.ts';

export interface SectionInfo { id: SettingsSection; label: string; description: string; keywords: string }
/** Order is the nav order. Keywords cover every row title in the section so search lands on the right page. */
export const SETTINGS_SECTIONS: readonly SectionInfo[] = [
  {id:'general', label:'General', description:'Sending, spelling and your settings file.', keywords:'mobile companion connected devices setup checklist onboarding first run welcome guide get started connect sign in docker permissions default model send key enter command return spellcheck spelling export import backup reset defaults json notifications notification mute quiet monitoring alerts dock badge bounce finished failed inherited provenance usage limit rate limit reset resume continue restart crash interrupted'},
  {id:'appearance', label:'Appearance', description:'Theme, text size and accessibility overrides.', keywords:'theme light dark mode system appearance colors text size zoom font scale reduce motion animation reduce transparency blur vibrancy accessibility summary card'},
  {id:'chat', label:'Chat', description:'How work shows up in the conversation.', keywords:'maths math formulas equations latex tex inline diffs file changes code additions removals conversation transcript diff defaults split unified wrap ignore whitespace full file diff text size archive idle chats auto-archive automatic cleanup full access confirmation don\'t ask again permissions dictation dictate microphone mic voice speech to text transcription whisper'},
  {id:'providers', label:'Providers', description:'Accounts, sign-ins and model endpoints.', keywords:'accounts providers models api key endpoint sign in chatgpt claude openai connection'},
  {id:'models', label:'Models', description:'Which models the picker offers, their capabilities and prices.', keywords:'models model picker visibility hide show hidden catalog capabilities context window images tool search reasoning price pricing cost dollars tokens excluded unavailable'},
  {id:'memory', label:'Memory', description:'What Muster remembers across chats.', keywords:'memory remember hindsight recall facts'},
  {id:'plugins', label:'Skills & plugins', description:'Installed plugins and skills with their scope.', keywords:'plugins skills extensions mcp servers apps inventory scope inheritance'},
  {id:'environments', label:'Environments', description:'Where agents run: '+device().lower+' or an isolated Linux sandbox.', keywords:'environments environment sandbox container linux docker local host this mac this pc this computer isolated copy worktree run location'},
  {id:'automations', label:'Automations', description:'Scheduled and file-triggered agent work.', keywords:'automations automation schedule scheduled cron recurring trigger file watch runs history'},
  {id:'integrations', label:'Integrations', description:'Connect your team’s servers (Muster Server or Multica): their projects, tasks and agents show up in the app.', keywords:'browser sign-ins chrome cookies copy profile logged in muster server remote connect self-hosted team sign in integrations connection server deployment url api token org projects agents roster this mac off test link import disconnect sign in password browser gitlab bitbucket glab merge request git host token app password self-hosted'},
  {id:'shortcuts', label:'Shortcuts', description:'Keyboard shortcuts from the app menus.', keywords:'keyboard shortcuts hotkeys accelerators keys bindings'},
  {id:'diagnostics', label:'Diagnostics', description:'Versions, processes and the runtime log.', keywords:'diagnostics version electron node core log memory cpu processes metrics debug support redacted'},
  {id:'storage', label:'Storage', description:'Disk use by category, with safe cleanup.', keywords:'storage disk space size attachments scratch cleanup clean delete sqlite database worktrees libreoffice office word powerpoint document runtime'},
  // Muster Server's web UI only (#199): your account, and the admin console for owners and admins. Never in the desktop app.
  {id:'server', label:'Server', description:'Your account and, for admins, people, invites, usage and connectors.', keywords:'server account password sign out admin people users roles invites invite link access revoke sessions usage cost per person ledger connectors slack telegram mattermost audit'},
];

/** The Server section exists only in the web UI; the desktop app shows exactly the sections it always had. */
export function visibleSections(web: boolean = isWebHost()): SectionInfo[] { return SETTINGS_SECTIONS.filter(section => section.id !== 'server' || web); }

/** Search terms for Integrations › Phone, only while phone access is on (it stays hidden until the phone app ships). */
const PHONE_KEYWORDS = 'phone mobile app pair pairing qr relay iphone android revoke';

/** Every whitespace-separated term must appear in the label, description or keywords. */
export function filterSections(query: string, sections: readonly SectionInfo[] = visibleSections(), settings?: {'integrations.phoneAccess'?: boolean}): SectionInfo[] {
  const terms = query.toLocaleLowerCase().split(/\s+/).filter(Boolean);
  if (!terms.length) return [...sections];
  return sections.filter(section => {
    const keywords = section.id === 'integrations' && settings?.['integrations.phoneAccess'] === true ? `${section.keywords} ${PHONE_KEYWORDS}` : section.keywords;
    const haystack = `${section.label} ${section.description} ${keywords}`.toLocaleLowerCase();
    return terms.every(term => haystack.includes(term));
  });
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = bytes / 1024, unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit++; }
  return `${value >= 100 ? value.toFixed(0) : value.toFixed(1)} ${units[unit]}`;
}
