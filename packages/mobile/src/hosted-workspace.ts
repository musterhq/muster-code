/** The saved browser shortcut never stores a password or a session. */
import * as SecureStore from 'expo-secure-store';

const HOSTED_KEY = 'muster.hostedWorkspace.origin.v1';

export function hostedWorkspaceOrigin(value: string): string | null {
  const raw = value.trim();
  if (!/^https:\/\/[^/?#]+\/?$/i.test(raw) || raw.includes('\\') || /\s/.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.protocol !== 'https:' || url.username || url.password || url.pathname !== '/' || url.search || url.hash || !url.hostname) return null;
  return url.origin;
}

/** An invitation is the team's HTTPS invite link, or just the server address. Anything else is refused. */
export function hostedInvite(value: string): {origin: string; url: string; invite: boolean} | null {
  const raw = value.trim();
  const origin = hostedWorkspaceOrigin(raw);
  if (origin) return {origin, url: origin, invite: false};
  if (!raw.startsWith('https://') || raw.includes('\\') || /\s/.test(raw)) return null;
  let url: URL;
  try { url = new URL(raw); } catch { return null; }
  if (url.username || url.password || url.search || url.hash || !/^\/invite\/[A-Za-z0-9_-]{10,200}$/.test(url.pathname)) return null;
  return {origin: url.origin, url: url.origin + url.pathname, invite: true};
}

export async function loadHostedWorkspace(): Promise<string | null> {
  try { return hostedWorkspaceOrigin(await SecureStore.getItemAsync(HOSTED_KEY) ?? ''); } catch { return null; }
}
export async function saveHostedWorkspace(origin: string): Promise<void> { await SecureStore.setItemAsync(HOSTED_KEY, origin); }
export async function forgetHostedWorkspace(): Promise<void> { await SecureStore.deleteItemAsync(HOSTED_KEY); }
