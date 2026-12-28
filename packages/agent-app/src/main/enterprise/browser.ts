import { visiblePageText } from './browser-observation.ts';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { BrowserWindow, Session } from 'electron';
import { BrowserWorkspaceController, type BrowserRuntime } from '../browser-workspace.ts';
import { browserAddress, type BrowserBounds } from '../../shared/browser-protocol.ts';

type Access = { site_id: string; user: string; hosts: string[]; agent?: boolean; publicWeb?:boolean };
type Authorize = (workspace: string) => Promise<Access>;
type Runtime = BrowserRuntime & { confirm: (win: BrowserWindow) => Promise<boolean> };
type Lease = { token: string; workspace: string; bounds?: BrowserBounds; queue: Promise<unknown> };
type Profile = {
  key: string;
  hosts: Set<string>;
  publicWeb:boolean;
  session: Session;
  controller: BrowserWorkspaceController;
  tabs: string[];
  active: string;
  notice: string;
  find?: { id: string; request: number; contentsId: number; url: string };
};
export type ManagedBrowserState = {
  lease: string;
  active: string;
  hosts: string[];
  publicWeb?:boolean;
  notice: string;
  tabs: {
    id: string;
    revision: number;
    url: string;
    title: string;
    loading: boolean;
    back: boolean;
    forward: boolean;
    failed: boolean;
  }[];
};
function runtime(): Runtime {
  const { session, WebContentsView, dialog } = createRequire(__filename)(
    'electron'
  ) as typeof import('electron');
  return {
    getSession: (partition) => session.fromPartition(partition, { cache: false }),
    createView: (options) => new WebContentsView(options),
    confirm: async (win) =>
      (
        await dialog.showMessageBox(win, {
          type: 'question',
          message: 'Clear this workspace’s browser data?',
          detail:
            'This closes its browser tabs and signs you out of websites in this workspace. Your other accounts are unaffected.',
          buttons: ['Cancel', 'Clear browser data'],
          cancelId: 0,
          defaultId: 0,
          noLink: true,
        })
      ).response === 1,
  };
}
const denied = () => new Error('Workspace browser access is unavailable.');

function policy(grant: Access) {
  if (!grant.site_id || !grant.user || !Array.isArray(grant.hosts) || (!grant.hosts.length && !(grant.publicWeb && grant.agent))) throw denied();
  const hosts = new Set<string>();
  for (const value of grant.hosts) {
    if (typeof value !== 'string' || !/^[a-z\d.-]+(?::[1-9]\d{0,4})?$/i.test(value)) throw denied();
    const url = new URL('https://' + value);
    if (url.host !== value.toLowerCase().replace(/:443$/, '') || url.hostname.endsWith('.')) throw denied();
    hosts.add(url.host);
  }
  const publicWeb = grant.publicWeb===true && grant.agent===true;
  return { hosts, publicWeb, agent: grant.agent === true, key: JSON.stringify([grant.site_id, grant.user, publicWeb, [...hosts].sort()]) };
}

function allowed(value: string, hosts: Set<string>, publicWeb=false) {
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      (hosts.has(url.host) || (publicWeb && url.protocol==='https:' && !url.port &&
        /^[a-z0-9.-]+\.[a-z][a-z0-9-]+$/i.test(url.hostname) && !/\.(?:internal|localhost|local|lan|home|arpa)$/i.test(url.hostname))) &&
      (url.protocol === 'https:' ||
        (url.protocol === 'http:' &&
          url.hostname === '127.0.0.1' &&
          !!url.port &&
          value.startsWith('http://' + url.host + '/')))
    );
  } catch {
    return false;
  }
}

/** A managed browser always owns a fresh, nonpersistent Electron partition.
 * No vault, preload, profile import, downloads folder or password manager. */
export class EnterpriseBrowser {
  private lease?: Lease;
  private profile?: Profile;
  private pending = false;
  private win: BrowserWindow;
  private authorize: Authorize;
  private runtime: Runtime;
  constructor(win: BrowserWindow, authorize: Authorize, platform: Runtime = runtime()) {
    this.win = win;
    this.authorize = authorize;
    this.runtime = platform;
    win.once('closed', () => void this.clear());
  }
  private async purge() {
    const old = this.profile;
    this.profile = undefined;
    if (!old) return;
    old.controller.dispose();
    // Keep the request filter installed and fail closed while any background work drains.
    old.session.webRequest.onBeforeRequest((_details, done) => done({ cancel: true }));
    await Promise.allSettled([
      old.session.closeAllConnections(),
      old.session.clearStorageData(),
      old.session.clearAuthCache(),
      old.session.clearCache(),
    ]);
  }
  clear() {
    this.lease = undefined;
    return this.purge();
  }
  private revoke(lease: Lease) {
    if (this.lease !== lease) return;
    void this.clear();
    if (!this.win.isDestroyed() && !this.win.webContents.isDestroyed()) {
      this.win.webContents.send('muster:browser-state', { lease: lease.token, denied: true });
    }
  }
  private snapshot(lease: Lease, profile: Profile): ManagedBrowserState {
    const { controller, hosts } = profile;
    return {
      lease: lease.token,
      active: profile.active,
      hosts: [...hosts],
      publicWeb: profile.publicWeb,
      notice: profile.notice,
      tabs: profile.tabs
        .filter((id) => controller.hasTab(id))
        .map((id) => {
          const state = controller.status(id);
          return {
            id,
            revision: state.revision,
            title: state.title,
            url: allowed(state.url, hosts, profile.publicWeb) ? state.url : '',
            loading: state.loading,
            back: state.canGoBack,
            forward: state.canGoForward,
            failed: !!(state.error || state.loadError || state.certificateError),
          };
        }),
    };
  }
  private publish() {
    if (this.pending) return;
    this.pending = true;
    queueMicrotask(() => {
      this.pending = false;
      const lease = this.lease,
        profile = this.profile;
      if (!lease || !profile || this.win.isDestroyed() || this.win.webContents.isDestroyed()) return;
      this.win.webContents.send('muster:browser-state', this.snapshot(lease, profile));
    });
  }
  private async verify(lease: Lease) {
    try {
      const grant = policy(await this.authorize(lease.workspace));
      if (this.lease !== lease || this.win.isDestroyed() || (this.profile && this.profile.key !== grant.key))
        throw denied();
      return grant;
    } catch {
      this.revoke(lease);
      throw denied();
    }
  }
  private create(lease: Lease, grant: ReturnType<typeof policy>) {
    const storage = this.runtime.getSession('muster-enterprise-' + randomUUID());
    const live = () => this.lease === lease && this.profile?.session === storage;
    const blocked = () => {
      if (!live() || !this.profile) return;
      this.profile.notice = 'Ask your administrator to approve this website for your workspace.';
      this.publish();
    };
    storage.webRequest.onBeforeRequest((details, done) => {
      if (!live() || !allowed(details.url, grant.hosts, grant.publicWeb)) {
        if (details.resourceType === 'mainFrame') blocked();
        done({ cancel: true });
        return;
      }
      // A link or redirect can navigate without a command from the renderer.
      if (details.resourceType === 'mainFrame') {
        void this.verify(lease).then(
          () => done({ cancel: !live() }),
          () => done({ cancel: true })
        );
      } else done({ cancel: false });
    });
    const controller = new BrowserWorkspaceController(this.win, () => this.publish(), {
      // Ignore the personal controller's partition naming scheme entirely.
      getSession: () => storage,
      createView: (options) => {
        const view = this.runtime.createView({
          webPreferences: { ...options.webPreferences, session: storage },
        });
        const contents = view.webContents;
        contents.on('found-in-page', (_event, result) => {
          const profile = this.profile;
          if (!live() || !profile?.find || !result.finalUpdate || profile.find.request !== result.requestId ||
              profile.active !== profile.find.id || profile.find.contentsId !== contents.id || contents.isDestroyed() ||
              !profile.controller.hasTab(profile.active) || !profile.controller.status(profile.active).visible ||
              profile.find.url !== contents.getURL()) return;
          profile.notice = result.matches ? `${result.activeMatchOrdinal} of ${result.matches} matches` : 'No matches on this page.';
          this.publish();
        });
        const check = (event: { url: string; preventDefault(): void }) => {
          if (!live() || !allowed(event.url, grant.hosts, grant.publicWeb)) {
            event.preventDefault();
            blocked();
          }
        };
        contents.on('will-navigate', check);
        contents.on('will-frame-navigate', check);
        contents.on('will-redirect', check);
        // The shared controller registers its default popup policy synchronously during creation.
        queueMicrotask(() => {
          if (!contents.isDestroyed()) contents.setWindowOpenHandler(() => ({ action: 'deny' }));
        });
        return view;
      },
    });
    const profile: Profile = { ...grant, session: storage, controller, tabs: [], active: '', notice: '' };
    this.profile = profile;
    return profile;
  }
  private add(lease: Lease, profile: Profile, url?: string) {
    const owner = 'browser:' + randomUUID();
    profile.controller.open({ owner, profileId: 'managed', surfaceId: lease.token, url });
    profile.tabs.push(owner);
    profile.active = owner;
  }
  private show(lease: Lease, profile: Profile) {
    const { controller, active } = profile;
    if (
      !lease.bounds ||
      !active ||
      !controller.hasTab(active) ||
      !allowed(controller.status(active).url, profile.hosts, profile.publicWeb)
    )
      controller.hideAll();
    else controller.position({ owner: active, surfaceId: lease.token, bounds: lease.bounds });
  }
  async run(args: Record<string, string>) {
    const { workspace, action, lease: token } = args;
    if (
      typeof workspace !== 'string' ||
      !workspace.trim() ||
      workspace.length > 256 ||
      typeof token !== 'string' ||
      !/^[-a-zA-Z0-9_]{1,100}$/.test(token)
    )
      throw denied();
    if (action === 'mount') {
      void this.clear();
      this.lease = { workspace, token, queue: Promise.resolve() };
    }
    const lease = this.lease;
    if (!lease || token !== lease.token || workspace !== lease.workspace) throw denied();
    // Hiding must never wait on the site or a previous request.
    if (action === 'unmount') {
      await this.clear();
      return;
    }
    if (action === 'hide') {
      lease.bounds = undefined;
      this.profile?.controller.hideAll();
      return;
    }
    if (action === 'position' || action === 'mount') {
      const bounds = {
        x: Number(args.x),
        y: Number(args.y),
        width: Number(args.width),
        height: Number(args.height),
      };
      lease.bounds =
        Object.values(bounds).every(Number.isFinite) && bounds.width > 0 && bounds.height > 0
          ? bounds
          : undefined;
      if (!lease.bounds) this.profile?.controller.hideAll();
    }
    const operation = lease.queue.then(() => this.execute(lease, args));
    lease.queue = operation.catch(() => {});
    return operation;
  }
  private async execute(lease: Lease, args: Record<string, string>) {
    if (this.lease !== lease) throw denied();
    let grant = await this.verify(lease);
    if (this.lease !== lease) throw denied();
    const { action } = args;
    if (action === 'clearCookies' && (await this.runtime.confirm(this.win))) {
      if (this.lease !== lease) throw denied();
      await this.purge();
      grant = await this.verify(lease);
    }
    if (this.lease !== lease) throw denied();
    const profile = this.profile ?? this.create(lease, grant);
    const { controller } = profile;
    profile.tabs = profile.tabs.filter((id) => controller.hasTab(id));
    if (!profile.tabs.includes(profile.active)) profile.active = profile.tabs[0] ?? '';
    const active = profile.active;
    if (!['check', 'position'].includes(action)) profile.notice = '';
    const url = () => {
      let address = '';
      try {
        const raw = args.url.trim();
        // Search is an address-bar action only. Never forward URLs, credentials, or blocked
        // destinations to a search engine. The same site and workspace policy covers results.
        const search = action === 'navigate' && (grant.publicWeb || grant.hosts.has('html.duckduckgo.com')) &&
          !grant.hosts.has(raw.toLowerCase()) && raw.length <= 256 &&
          /^[\p{L}\p{N}][\p{L}\p{M}\p{N} '’,-]*$/u.test(raw) &&
          !/^(?:localhost|password|token|secret|api[ -]?key|bearer|otp)\b/i.test(raw);
        const normalized = search
          ? 'https://html.duckduckgo.com/html/?' + new URLSearchParams({q:raw})
          : browserAddress(raw);
        if (normalized.startsWith('https:') || /^(?:http:\/\/)?127\.0\.0\.1:\d+(?:[/?#]|$)/i.test(raw))
          address = normalized;
      } catch {
        /* invalid address */
      }
      if (address && allowed(address, grant.hosts, grant.publicWeb)) return address;
      profile.notice = 'This address is unavailable. Ask your administrator to approve the site in Frappe.';
      return undefined;
    };
    if (action === 'find' || action === 'stopFind' || action === 'askSelection' || action === 'observe') {
      const state = active && controller.hasTab(active) ? controller.status(active) : undefined;
      const current = () => {
        if (this.lease !== lease || !lease.bounds || this.profile !== profile || !state ||
            !this.win.isFocused() || this.win.isMinimized() || !this.win.isVisible() ||
            active !== profile.active || active !== args.id || !controller.hasTab(active)) return;
        const now = controller.status(active);
        if ((action === 'observe' && args.revision !== String(now.revision)) || !now.visible || now.loading || now.error || now.loadError || now.certificateError ||
            now.revision !== state.revision || now.url !== args.url || !allowed(now.url, profile.hosts, profile.publicWeb)) return;
        const { contents } = controller.agentPage(active);
        if (!contents.isDestroyed() && contents.getURL() === now.url) return contents;
      };
      const contents = current();
      const unavailable = () => {
        profile.notice = 'Open the approved page and try again.';
        return this.snapshot(lease, profile);
      };
      if (!contents) return unavailable();
      if (action === 'askSelection' || action === 'observe') {
        if (!grant.agent) return unavailable();
        // Only the active top-level document, in an isolated world.
        // No page code, clipboard, form values, injected input or script supplied by the caller.
        const selected: unknown = await contents.executeJavaScriptInIsolatedWorld(1048, [{code: action === 'observe' ? visiblePageText : `(() => {
          const selected = window.getSelection();
          if (!selected || selected.isCollapsed || selected.rangeCount !== 1 ||
              document.activeElement?.matches('input, textarea, iframe, [contenteditable]') ||
              document.activeElement?.isContentEditable) return '';
          const range = selected.getRangeAt(0);
          if (!range.getClientRects().length || !range.startContainer.isConnected ||
              range.startContainer.parentElement?.isContentEditable || range.endContainer.parentElement?.isContentEditable) return '';
          return selected.toString().trim().slice(0, 1501);
        })()`}], false).catch(() => '');
        const fresh = await this.verify(lease);
        if (!fresh.agent || current() !== contents) return unavailable();
        if (typeof selected === 'string' && selected.trim() && selected.length <= 1500) {
          // The response is private to this request. Never retain it in the profile or publish it.
          return { ...this.snapshot(lease, profile), ...(action === 'observe'
            ? {observation: selected.trim()} : {selection: selected.trim()}) };
        }
        profile.notice = action === 'observe' ? 'No readable page text is visible.'
          : 'Select up to 1,500 characters of page text outside a form.';
      } else if (action === 'stopFind') {
        profile.find = undefined;
        contents.stopFindInPage('clearSelection');
      } else {
        if (typeof args.query !== 'string' || !args.query.trim() || args.query.length > 200) return unavailable();
        const request = contents.findInPage(args.query, {forward: args.direction !== 'back', findNext: args.repeat !== '1'});
        profile.find = {id: active, request, contentsId: contents.id, url: args.url};
      }
      return this.snapshot(lease, profile);
    }
    if (!['check', 'position'].includes(action)) profile.find = undefined;
    switch (action) {
      case 'mount':
        this.add(lease, profile, args.url ? url() : undefined);
        break;
      case 'new':
        if (profile.tabs.length >= 8) profile.notice = 'Close a tab to open another.';
        else this.add(lease, profile);
        break;
      case 'select':
      case 'close':
        if (!profile.tabs.includes(args.id)) throw denied();
        if (action === 'select') profile.active = args.id;
        else {
          controller.close(args.id);
          profile.tabs = profile.tabs.filter((id) => id !== args.id);
          if (active === args.id) profile.active = profile.tabs.at(-1) ?? '';
        }
        break;
      case 'navigate': {
        const address = url();
        if (address && active) controller.navigate({ owner: active, url: address });
        break;
      }
      case 'back':
      case 'forward':
      case 'reload':
      case 'stop':
        if (active) controller[action](active);
        break;
      case 'check':
      case 'position':
      case 'clearCookies':
        break;
      default:
        throw denied();
    }
    if (!profile.active) this.add(lease, profile);
    this.show(lease, profile);
    return this.snapshot(lease, profile);
  }
}
