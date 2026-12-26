/**
 * UX-13: below NAV_AUTO_COLLAPSE_WIDTH the sidebar steps aside so the conversation keeps a usable column,
 * and comes back when the window widens again. The collapse is not persisted, and a manual toggle while
 * narrow takes over (we never re-open a sidebar the user closed, or close one they re-opened).
 */
export const NAV_AUTO_COLLAPSE_WIDTH = 960;

/** Below this width the open sidebar is a drawer over the page (app-shell.css), not a column beside it. */
export const PHONE_NAV_QUERY = '(max-width: 640px)';

export function nextAutoNav(input: {narrow: boolean; navHidden: boolean; autoCollapsed: boolean}): {navHidden: boolean; autoCollapsed: boolean} | null {
  if (input.narrow && !input.navHidden && !input.autoCollapsed) return {navHidden: true, autoCollapsed: true};
  if (!input.narrow && input.autoCollapsed) return {navHidden: false, autoCollapsed: false};
  return null;
}

export interface NavAccess { navHidden(): boolean; setNavHidden(hidden: boolean, options: {persist: false}): void }

export function installResponsiveNav(nav: NavAccess, win: Window = window, options: {startedCollapsed?: boolean} = {}): () => void {
  if (typeof win.matchMedia !== 'function') return () => {};
  const query = win.matchMedia(`(max-width: ${NAV_AUTO_COLLAPSE_WIDTH - 1}px)`);
  // The store may already have folded the sidebar away for a narrow window before the first paint: that fold is ours, so widening undoes it.
  let autoCollapsed = Boolean(options.startedCollapsed) && nav.navHidden();
  let expectHidden: boolean | null = autoCollapsed ? true : null;
  const apply = () => {
    const navHidden = nav.navHidden();
    // The user toggled while we held the sidebar collapsed: their choice wins from here on.
    if (autoCollapsed && expectHidden !== null && navHidden !== expectHidden) autoCollapsed = false;
    const next = nextAutoNav({narrow: query.matches, navHidden, autoCollapsed});
    if (!next) return;
    autoCollapsed = next.autoCollapsed;
    expectHidden = next.autoCollapsed ? next.navHidden : null;
    if (next.navHidden !== navHidden) nav.setNavHidden(next.navHidden, {persist: false});
  };
  apply();
  query.addEventListener?.('change', apply);
  return () => query.removeEventListener?.('change', apply);
}

/** Open dialogs, menus and lists own Esc: the drawer only closes when nothing above it would. */
const ESC_OWNERS = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [aria-modal="true"]';

export interface DrawerEscape { /** Call as the drawer opens: whatever has focus then (the button that opened it) gets it back on Esc. */ opened(): void; dispose(): void }

/**
 * On a phone the open sidebar is a drawer over the page: Esc closes it, like its backdrop does, and focus goes back to the
 * button that opened it (else the sidebar toggle), so a keyboard user is not left on a control the drawer just hid.
 */
export function installDrawerEscape(nav: NavAccess, win: Window = window, toggle = '.nav-toggle'): DrawerEscape {
  const doc = win.document;
  let opener: HTMLElement | null = null;
  const onKey = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented || nav.navHidden()) return;
    if (typeof win.matchMedia !== 'function' || !win.matchMedia(PHONE_NAV_QUERY).matches) return;
    if (doc.querySelector(ESC_OWNERS)) return;
    event.preventDefault();
    nav.setNavHidden(true, {persist: false});
    const back = opener?.isConnected ? opener : doc.querySelector<HTMLElement>(toggle);
    opener = null;
    back?.focus?.({preventScroll: true});
  };
  win.addEventListener('keydown', onKey);
  return {
    opened() { const active = doc.activeElement as HTMLElement | null; opener = active && active !== doc.body ? active : null; },
    dispose() { win.removeEventListener('keydown', onKey); },
  };
}
