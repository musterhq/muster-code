export type Preferences = {
  theme: 'system' | 'light' | 'dark';
  font: 'system' | 'sans' | 'serif' | 'mono';
  widgetInbox: boolean;
  widgetDrafts: boolean;
  compact: boolean;
  reducedMotion: boolean;
  textSize: 'small' | 'default' | 'large';
  enter: 'send' | 'newline';
  muteBanners: boolean;
};

export const defaults: Preferences = {
  theme: 'system',
  font: 'system',
  widgetInbox: false,
  widgetDrafts: false,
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
      font: stored.font === 'sans' || stored.font === 'serif' || stored.font === 'mono' ? stored.font : 'system',
      widgetInbox: stored.widgetInbox === true,
      widgetDrafts: stored.widgetDrafts === true,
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
  { id: 'appearance', title: 'Appearance', terms: 'theme dark light system spacing compact density motion animation text size font typeface sans serif mono' },
  { id: 'chat', title: 'Chat', terms: 'enter send newline new line keyboard composer shortcut' },
  { id: 'notifications', title: 'Notifications', terms: 'banner inbox alert mute update' },
  { id: 'account', title: 'Account', terms: 'user site device phone mobile qr scan connect reset sign out permissions frappe' },
  { id: 'connections', title: 'Connections', terms: 'personal connect provider accounts integrations' },
];

export function workLabel(labels: Record<string,string> | undefined, key: string, fallback: string) {
  const value = labels?.[key];
  return typeof value === 'string' && value.trim() ? value.trim() : fallback;
}

export function sections(query: string, connections: boolean, labels?: Record<string,string>, widgets: string[] = []) {
  const q = query.trim().toLowerCase();
  return catalogue.filter(s => s.id !== 'connections' || connections).flatMap(section => {
    const title = workLabel(labels, section.id === 'chat' ? 'chats' : section.id, section.title);
    const extra = widgets.length && section.id === 'appearance' ? 'widgets ' + widgets.join(' ') : '';
    return [title, section.title, section.terms, extra].join(' ').toLowerCase().includes(q)
      ? [{...section, title}] : [];
  });
}
