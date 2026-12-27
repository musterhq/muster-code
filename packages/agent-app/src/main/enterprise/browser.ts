import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { BrowserWindow, Session } from 'electron';
import { BrowserWorkspaceController, type BrowserRuntime } from '../browser-workspace.ts';
import { browserAddress, type BrowserBounds } from '../../shared/browser-protocol.ts';

type Access = { site_id: string; user: string; hosts: string[] };
type Authorize = (workspace: string) => Promise<Access>;
type Runtime = BrowserRuntime & { confirm: (win: BrowserWindow) => Promise<boolean> };
type Lease = { token: string; workspace: string; bounds?: BrowserBounds; queue: Promise<unknown> };
type Profile = {
  key: string;
  hosts: Set<string>;
  session: Session;
  controller: BrowserWorkspaceController;
  tabs: string[];
  active: string;
  notice: string;
};
export type ManagedBrowserState = {
  lease: string;
  active: string;
  hosts: string[];
  notice: string;
  tabs: {
    id: string;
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
  if (!grant.site_id || !grant.user || !Array.isArray(grant.hosts) || !grant.hosts.length) throw denied();
  const hosts = new Set<string>();
  for (const value of grant.hosts) {
    if (typeof value !== 'string' || !/^[a-z\d.-]+(?::[1-9]\d{0,4})?$/i.test(value)) throw denied();
    const url = new URL('https://' + value);
    if (url.host !== value.toLowerCase().replace(/:443$/, '') || url.hostname.endsWith('.')) throw denied();
    hosts.add(url.host);
  }
  return { hosts, key: JSON.stringify([grant.site_id, grant.user, [...hosts].sort()]) };
}

function allowed(value: string, hosts: Set<string>) {
  try {
    const url = new URL(value);
    return (
      !url.username &&
      !url.password &&
      hosts.has(url.host) &&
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
      notice: profile.notice,
      tabs: profile.tabs
        .filter((id) => controller.hasTab(id))
        .map((id) => {
          const state = controller.status(id);
          return {
            id,
            title: state.title,
            url: allowed(state.url, hosts) ? state.url : '',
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
      this.profile.notice = 'This site isn’t approved for your workspace.';
      this.publish();
    };
    storage.webRequest.onBeforeRequest((details, done) => {
      if (!live() || !allowed(details.url, grant.hosts)) {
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
        const check = (event: { url: string; preventDefault(): void }) => {
          if (!live() || !allowed(event.url, grant.hosts)) {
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
      !allowed(controller.status(active).url, profile.hosts)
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
        const normalized = browserAddress(raw);
        if (normalized.startsWith('https:') || /^(?:http:\/\/)?127\.0\.0\.1:\d+(?:[/?#]|$)/i.test(raw))
          address = normalized;
      } catch {
        /* invalid address */
      }
      if (address && allowed(address, grant.hosts)) return address;
      profile.notice = 'Enter an approved website address.';
      return undefined;
    };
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
