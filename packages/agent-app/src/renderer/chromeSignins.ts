/**
 * #911: which of the person's copied Chrome sign-ins a browser tab should open in. A tab that is still on a default store
 * (Personal, or its folder's or Project's) asks main which store holds a sign-in for the page; a store the person chose by
 * hand is never replaced. Only a store id and a name travel here; cookie values never leave the main process.
 */
import {invoke} from './bridge';

export const isChromeStore = (id: string): boolean => id.startsWith('chrome-');

const PICKED = 'muster.browserProfilePicked', PICKED_LIMIT = 200;
function pickedList(): string[] {
  try { const value = JSON.parse(localStorage.getItem(PICKED) ?? '[]'); return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []; } catch { return []; }
}
/** The person chose this tab's store from the profile menu: routing leaves it alone from now on, also after a reload. */
export function markProfilePicked(owner: string): void {
  try { const list = pickedList().filter(item => item !== owner); list.push(owner); localStorage.setItem(PICKED, JSON.stringify(list.slice(-PICKED_LIMIT))); } catch { /* Storage unavailable: the choice lasts for this session only. */ }
}
export const profileWasPicked = (owner: string): boolean => pickedList().includes(owner);

/** The store for a page, or undefined when no copied sign-in fits it (or main cannot say). `used` records the person's own choice. */
export async function routeSignin(url: string, used?: string): Promise<string | undefined> {
  if (!/^https?:\/\//i.test(url)) return undefined;
  try {
    const {profileId} = await invoke('browser.routeSignin', {url, ...(used ? {used} : {})});
    return profileId && isChromeStore(profileId) ? profileId : undefined;
  } catch { return undefined; }
}

/** Names for the copied stores, so a tab says "Chrome · Work" and not "chrome-profile-1". Filled whenever the list is read. */
const names = new Map<string, string>();
export const chromeStoreName = (id: string): string | undefined => names.get(id);
export interface ImportedChromeStore {id: string; name: string}
export async function importedChromeStores(): Promise<ImportedChromeStore[]> {
  try {
    const status = await invoke('browser.signins', undefined);
    for (const profile of status.profiles) names.set(profile.id, profile.name);
    return status.profiles.filter(profile => profile.imported).map(profile => ({id: profile.id, name: profile.name}));
  } catch { return []; }
}
