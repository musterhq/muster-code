export type Preferences = {
  theme: 'system' | 'light' | 'dark';
  compact: boolean;
  reducedMotion: boolean;
  textSize: 'small' | 'default' | 'large';
  enter: 'send' | 'newline';
  muteBanners: boolean;
};

export const defaults: Preferences = {
  theme: 'system',
  compact: false,
  reducedMotion: false,
  textSize: 'default',
  enter: 'send',
  muteBanners: false,
};

export function preferenceKey(site: string, user: string) {
  return JSON.stringify(['muster.appearance', site, user]);
}

export function restore(raw: string | null | undefined): Preferences {
  try {
    const stored = JSON.parse(raw ?? '{}') ?? {};
    return {
      theme: stored.theme === 'light' || stored.theme === 'dark' ? stored.theme : 'system',
      compact: stored.compact === true,
      reducedMotion: stored.reducedMotion === true,
      textSize: stored.textSize === 'small' || stored.textSize === 'large' ? stored.textSize : 'default',
      enter: stored.enter === 'newline' ? 'newline' : 'send',
      muteBanners: stored.muteBanners === true,
    };
  } catch {
    return { ...defaults };
  }
}

export function sendsOnEnter(
  value: Preferences,
  e: { key: string; shiftKey: boolean; composing: boolean; modifier?: boolean }
) {
  if (e.key !== 'Enter' || e.shiftKey || e.composing) return false;
  return value.enter === 'send' || e.modifier === true;
}

export type SectionId = 'appearance' | 'chat' | 'notifications' | 'account' | 'connections';

const catalogue: { id: SectionId; title: string; terms: string }[] = [
  { id: 'appearance', title: 'Appearance', terms: 'theme dark light system spacing compact density motion animation text size font' },
  { id: 'chat', title: 'Chat', terms: 'enter send newline new line keyboard composer shortcut' },
  { id: 'notifications', title: 'Notifications', terms: 'banner inbox alert mute update' },
  { id: 'account', title: 'Account', terms: 'user site device reset sign out permissions frappe' },
  { id: 'connections', title: 'Connections', terms: 'personal connect provider accounts integrations' },
];

export function sections(query: string, connections: boolean) {
  const q = query.trim().toLowerCase();
  return catalogue.filter(
    (s) =>
      (s.id !== 'connections' || connections) &&
      (!q || (s.title + ' ' + s.terms).toLowerCase().includes(q))
  );
}
