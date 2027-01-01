import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { BROWSER_MCP, BROWSER_NOTE, COMPUTER_MCP, COMPUTER_USE_NOTE, MUSTER_COMPUTER_NOTE, READ_ONLY_NOTE } from '../../shared/computer-use.ts';
import { BROWSER_PACK, COMPUTER_PACK, LAZY_TOOLS_ENV } from '../../shared/tool-packs.ts';
import { chatLazyPacks, notePackUse, type LazyPacks } from '../tool-pack-use.ts';
import type { ComputerControlOwner, ComputerControlReason } from '../../shared/domains/computer-protocol.ts';
import { DEVICE_MCP, DEVICE_MCP_LAUNCHER_ENV, DEVICE_NOTE } from '../../shared/device-protocol.ts';
import { setToolImageStore, TOOL_IMAGE_ID, TOOL_IMAGE_MIME, imageSize } from '../tool-event-details.ts';
import { currentPluginPlan } from '../plugin-providers.ts';
import { ComputerLeaseEndpoint, type ComputerLease, type ComputerPark } from '../computer-lease-endpoint.ts';
import type { DomainContext, DomainModule } from './types.ts';

/** Main sets this to the stdio launcher of the in-app browser MCP bridge once its local endpoint is listening. */
export const BROWSER_MCP_LAUNCHER_ENV = 'MUSTER_BROWSER_MCP_LAUNCHER';
/** #721: main sets this to the launcher of Muster's own computer-use server (macOS, when the helper shipped). */
export const COMPUTER_MCP_LAUNCHER_ENV = 'MUSTER_COMPUTER_MCP_LAUNCHER';
const runnable = (file: string | undefined): file is string => !!file && path.isAbsolute(file) && fs.existsSync(file);
const MAX_LEASES = 256;
const chatId = (input: Record<string, unknown>): string => {
  const value = input.chatId;
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) throw new Error('Invalid chat id.');
  return value;
};
const run = (file: string, args: string[]) => new Promise<void>((resolve, reject) => execFile(file, args, { timeout: 10_000 }, error => error ? reject(new Error(error.message.split('\n')[0])) : resolve()));
const SETTINGS: Record<string, string> = { accessibility: 'x-apple.systempreferences:com.apple.preference.security?Privacy_Accessibility', screen: 'x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture' };

export { chatLazyPacks, notePackUse, type LazyPacks } from '../tool-pack-use.ts';
const PACK_SERVERS = [BROWSER_PACK.server, COMPUTER_PACK.server];

/** Turn notes (and, when main runs the bridge, the per-chat browser MCP) for an agent-mode chat. `computerEndpoint` is the
 *  file of the take-control lease endpoint (#906); the server reads its address and token from it on each call. `lazy`
 *  (F06) puts a server's tools behind its proxy tool and says so in the notes. */
export function computerRunOptions(chat: { id: string; mode: string; permissionMode?: string }, launcher = process.env[BROWSER_MCP_LAUNCHER_ENV], computerLauncher = process.env[COMPUTER_MCP_LAUNCHER_ENV], deviceLauncher = process.env[DEVICE_MCP_LAUNCHER_ENV], computerEndpoint?: string, lazy: LazyPacks = {}) {
  if (chat.mode !== 'agent') return null;
  const readOnly = (chat.permissionMode ?? 'workspace') === 'read-only';
  // #363: main sets the device launcher only while the user allows agents to use devices (a separate opt-in).
  const browser = runnable(launcher), computer = runnable(computerLauncher), devices = runnable(deviceLauncher);
  const lazyBrowser = browser && lazy.browser === true, lazyComputer = computer && lazy.computer === true;
  const configOverrides: Record<string, string | number> = {
    // Codex spawns the bridge per chat; the chat id tells main which browser tab and lease it drives.
    ...(browser ? { [`mcp_servers.${BROWSER_MCP}.command`]: launcher!, [`mcp_servers.${BROWSER_MCP}.env.MUSTER_CHAT_ID`]: chat.id, [`mcp_servers.${BROWSER_MCP}.tool_timeout_sec`]: 120, ...(lazyBrowser ? { [`mcp_servers.${BROWSER_MCP}.env.${LAZY_TOOLS_ENV}`]: '1' } : {}) } : {}),
    // #721: Muster's own computer use; a read-only chat gets the read tools only (the server enforces it).
    ...(computer ? { [`mcp_servers.${COMPUTER_MCP}.command`]: computerLauncher!, [`mcp_servers.${COMPUTER_MCP}.env.MUSTER_CHAT_ID`]: chat.id, [`mcp_servers.${COMPUTER_MCP}.env.MUSTER_COMPUTER_READ_ONLY`]: readOnly ? '1' : '0', [`mcp_servers.${COMPUTER_MCP}.tool_timeout_sec`]: 90, ...(computerEndpoint ? { [`mcp_servers.${COMPUTER_MCP}.env.MUSTER_COMPUTER_ENDPOINT`]: computerEndpoint } : {}), ...(lazyComputer ? { [`mcp_servers.${COMPUTER_MCP}.env.${LAZY_TOOLS_ENV}`]: '1' } : {}) } : {}),
    ...(devices ? { [`mcp_servers.${DEVICE_MCP}.command`]: deviceLauncher!, [`mcp_servers.${DEVICE_MCP}.env.MUSTER_CHAT_ID`]: chat.id, [`mcp_servers.${DEVICE_MCP}.tool_timeout_sec`]: 330 } : {}),
  };
  return {
    developerInstructions: [browser ? (lazyBrowser ? BROWSER_PACK.lazyNote : BROWSER_NOTE) : '', computer ? (lazyComputer ? COMPUTER_PACK.lazyNote : MUSTER_COMPUTER_NOTE) : COMPUTER_USE_NOTE, devices ? DEVICE_NOTE : '', readOnly ? READ_ONLY_NOTE : ''].filter(Boolean).join('\n\n'),
    ...(Object.keys(configOverrides).length ? { configOverrides } : {}),
  };
}

/** #387: an agent turn that finds no launcher (the bridge failed to start at launch) starts it now, once, before giving up
 *  on the browser for this turn. Main registers the starter; tests and Muster Server have none. */
export async function ensureBrowserLauncher(chat: { mode: string }, wait = 5000): Promise<void> {
  if (chat.mode !== 'agent') return;
  const current = process.env[BROWSER_MCP_LAUNCHER_ENV];
  if (current && path.isAbsolute(current) && fs.existsSync(current)) return;
  const start = (globalThis as Record<symbol, unknown>)[Symbol.for('muster.browserBridgeStart')];
  if (typeof start !== 'function') return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  await Promise.race([Promise.resolve().then(() => (start as () => Promise<unknown>)()).catch(error => console.warn(`Agent browser bridge unavailable: ${error instanceof Error ? error.message : String(error)}`)), new Promise(resolve => { timer = setTimeout(resolve, wait); })]);
  clearTimeout(timer);
}

/** #906: who has control of each chat's computer and browser. Kept in SQLite, so a restart leaves the person in control;
 *  a bare test context with no database keeps it in memory. A chat that is not here is the agent's. */
function leaseStore(context: DomainContext) {
  const memory = new Map<string, { owner: 'user'; reason?: ComputerControlReason }>();
  let db: ReturnType<DomainContext['db']> | undefined;
  try {
    db = typeof context.db === 'function' ? context.db() : undefined;
    db?.exec(`CREATE TABLE IF NOT EXISTS computer_leases (chat_id TEXT PRIMARY KEY, reason TEXT, updated_at TEXT NOT NULL)`);
  } catch (error) { db = undefined; console.warn(`Take-control lease is kept in memory only: ${error instanceof Error ? error.message : String(error)}`); }
  if (db) for (const row of db.prepare('SELECT chat_id, reason FROM computer_leases ORDER BY updated_at').all() as Array<{ chat_id: string; reason: string | null }>) memory.set(row.chat_id, row.reason === 'input' ? { owner: 'user', reason: 'input' } : { owner: 'user' });
  const write = (run: () => void) => { try { run(); } catch (error) { console.warn(`Could not save the take-control lease: ${error instanceof Error ? error.message : String(error)}`); } };
  return {
    get: (id: string) => memory.get(id),
    set(id: string, lease: { owner: 'user'; reason?: ComputerControlReason }) {
      memory.delete(id);
      if (memory.size >= MAX_LEASES) { const oldest = memory.keys().next().value!; memory.delete(oldest); if (db) write(() => db!.prepare('DELETE FROM computer_leases WHERE chat_id = ?').run(oldest)); }
      memory.set(id, lease);
      if (db) write(() => db!.prepare('INSERT INTO computer_leases (chat_id, reason, updated_at) VALUES (?, ?, ?) ON CONFLICT(chat_id) DO UPDATE SET reason = excluded.reason, updated_at = excluded.updated_at').run(id, lease.reason ?? null, new Date().toISOString()));
    },
    delete(id: string) {
      memory.delete(id);
      if (db) write(() => db!.prepare('DELETE FROM computer_leases WHERE chat_id = ?').run(id));
    },
  };
}

/** Computer domain: tool screenshots, the take-control lease, macOS recovery, and the turn notes that keep computer use on. */
export function createComputerDomain(context: DomainContext): DomainModule & { leaseEndpoint: ComputerLeaseEndpoint } {
  const images = path.join(context.dataDir, 'tool-images');
  setToolImageStore(images);
  const leases = leaseStore(context);
  const leaseOf = (id: string): ComputerLease => leases.get(id) ?? { owner: 'agent' };
  const control = (id: string, owner: ComputerControlOwner, reason?: ComputerControlReason): ComputerLease => {
    if (owner === 'agent') leases.delete(id);
    else leases.set(id, reason ? { owner, reason } : { owner });
    const lease = leaseOf(id);
    context.emit({ type: 'computerControl', chatId: id, ...lease });
    // #906: Hand back carries on a run that stopped while the person had control.
    if (owner === 'agent') context.hooks.takeover?.()?.resume(id);
    return lease;
  };
  /** #906: the lease refused an agent's computer or browser call. Only a Take control the person pressed pauses the run; a
   *  pause for their own input ends by itself after a short idle, so the call's own wait covers it. */
  const park = async (id: string): Promise<ComputerPark> => {
    const lease = leaseOf(id);
    if (lease.owner !== 'user' || lease.reason !== undefined) return { paused: false };
    const paused = await context.hooks.takeover?.()?.pause(id).catch(() => null);
    return paused ? { paused: true, expiresAt: paused.expiresAt } : { paused: false };
  };
  // #906: the muster_computer server waits while the person has control and pauses when they use the driven app.
  const leaseEndpoint = new ComputerLeaseEndpoint({ dir: path.join(context.dataDir, 'agent-tools'), lease: leaseOf, control, park });
  // #776: Muster's computer use joins the turn only when it is the version chosen in Skills & plugins.
  const unsubscribe = context.hooks.addRunOptionsContributor(async chat => {
    await ensureBrowserLauncher(chat);
    const computerLauncher = currentPluginPlan(context.dataDir).musterComputer ? undefined : '';
    const endpoint = chat.mode === 'agent' && runnable(computerLauncher ?? process.env[COMPUTER_MCP_LAUNCHER_ENV])
      ? await leaseEndpoint.ensure().catch(error => { console.warn(`Computer-use take-control endpoint unavailable: ${error instanceof Error ? error.message : String(error)}`); return undefined; })
      : undefined;
    return computerRunOptions(chat, undefined, computerLauncher, undefined, endpoint, chatLazyPacks(chat.id));
  });
  // Bare test contexts may carry only some hooks; without this one every chat simply stays on demand.
  const offPackUse = typeof context.hooks.onProviderEvent === 'function' ? context.hooks.onProviderEvent(event => notePackUse(event.chat.id, event.method, event.params, PACK_SERVERS)) : () => undefined;
  return {
    leaseEndpoint,
    handlers: {
      'computer.image': input => {
        const id = input.id;
        if (typeof id !== 'string' || !TOOL_IMAGE_ID.test(id)) throw new Error('Invalid image id.');
        let buffer: Buffer;
        try { buffer = fs.readFileSync(path.join(images, id)); } catch { throw new Error('This screenshot is no longer available.'); }
        const mime = TOOL_IMAGE_MIME[id.split('.').pop()!]!, size = imageSize(buffer);
        return { mime, dataUrl: `data:${mime};base64,${buffer.toString('base64')}`, size: buffer.length, width: size?.width ?? 0, height: size?.height ?? 0 };
      },
      'computer.control': input => {
        const id = chatId(input), owner = input.owner;
        if (owner !== 'agent' && owner !== 'user') throw new Error('Invalid control owner.');
        if (input.reason !== undefined && input.reason !== 'input') throw new Error('Invalid control reason.');
        return control(id, owner, owner === 'user' && input.reason === 'input' ? 'input' : undefined);
      },
      'computer.lease': input => leaseOf(chatId(input)),
      'computer.park': input => park(chatId(input)),
      'computer.focusApp': async input => {
        const app = input.app;
        if (typeof app !== 'string' || !/^[\p{L}\p{N} ._&'()+-]{1,128}$/u.test(app)) throw new Error('Invalid app name.');
        if (process.platform !== 'darwin') throw new Error('Opening apps is available on macOS only.');
        await run('/usr/bin/open', ['-a', app]);
      },
      // Main answers with Electron's real probe; this is the honest answer outside the desktop shell.
      'computer.permissions': () => ({ platform: process.platform, accessibility: 'unknown', screen: 'unknown' }),
      'computer.openPermissionSettings': async input => {
        const url = typeof input.pane === 'string' && Object.hasOwn(SETTINGS, input.pane) ? SETTINGS[input.pane] : undefined;
        if (!url) throw new Error('Unknown settings pane.');
        if (process.platform !== 'darwin') throw new Error('Privacy settings are available on macOS only.');
        await run('/usr/bin/open', [url]);
      },
      // Screen capture needs Electron's desktopCapturer; main answers these before they reach the runtime.
      'computer.captureSources': () => { throw new Error('Window capture is available in the Muster desktop app only.'); },
      'computer.captureSource': () => { throw new Error('Window capture is available in the Muster desktop app only.'); },
      'computer.accessibilityText': () => ({ available: false, reason: 'Accessibility text is available in the Muster desktop app only.' }),
    },
    async dispose() { unsubscribe(); offPackUse(); setToolImageStore(undefined); await leaseEndpoint.dispose(); },
  };
}
