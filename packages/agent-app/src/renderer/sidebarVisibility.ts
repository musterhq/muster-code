/** Which sidebar sections are shown. Hiding never changes data, order, selection or expansion state; everything defaults to visible. */
export const SECTIONS = ['pinned', 'folders', 'projects', 'chats'] as const;
export type SidebarSection = typeof SECTIONS[number];
export type SidebarVisibility = Readonly<Record<SidebarSection, boolean>>;
export const ALL_VISIBLE: SidebarVisibility = {pinned: true, folders: true, projects: true, chats: true};
export const SECTION_LABEL: Readonly<Record<SidebarSection, string>> = {pinned: 'Pinned', folders: 'Folders', projects: 'Projects', chats: 'Chats'};
const PREFIX = 'muster.sidebar.visibility.v1';
/** Each signed-in hosted user has a key of their own; the desktop's own preferences use the `personal` scope. */
const keyOf = (scope: string): string => `${PREFIX}:${encodeURIComponent(scope.slice(0, 200))}`;

export function readVisibility(storage: Pick<Storage, 'getItem'> | undefined, scope = 'personal'): SidebarVisibility {
  try {
    const raw = storage?.getItem(keyOf(scope));
    if (!raw || raw.length > 1024) return ALL_VISIBLE;
    const parsed = JSON.parse(raw) as {version?: unknown; hidden?: unknown} | null;
    if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.hidden)) return ALL_VISIBLE;
    const hidden = new Set(parsed.hidden.filter((id): id is string => typeof id === 'string'));
    return Object.fromEntries(SECTIONS.map(id => [id, !hidden.has(id)])) as SidebarVisibility;
  } catch { return ALL_VISIBLE; }
}
export function saveVisibility(storage: Pick<Storage, 'setItem' | 'removeItem'> | undefined, visibility: SidebarVisibility, scope = 'personal'): boolean {
  try {
    const hidden = SECTIONS.filter(id => !visibility[id]);
    if (!hidden.length) storage?.removeItem(keyOf(scope)); else storage?.setItem(keyOf(scope), JSON.stringify({version: 1, hidden}));
    return true;
  } catch { return false; }
}
export const setSection = (visibility: SidebarVisibility, id: SidebarSection, shown: boolean): SidebarVisibility => ({...visibility, [id]: shown});
export const setAll = (shown: boolean): SidebarVisibility => Object.fromEntries(SECTIONS.map(id => [id, shown])) as SidebarVisibility;
export const allShown = (visibility: SidebarVisibility): boolean => SECTIONS.every(id => visibility[id]);
export const hiddenCount = (visibility: SidebarVisibility): number => SECTIONS.filter(id => !visibility[id]).length;
