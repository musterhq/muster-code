import { openLocalDrawing } from './cad.ts';
import { EnterpriseBrowser } from './browser.ts';
import { captureSource, captureSources } from '../computer-capture.ts';
import { desktopCapturer, BrowserWindow, ipcMain, shell, dialog } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ManagedSession, needsEntry, redirect, type Home } from './session.ts';

const callback = new URL(redirect);
function authorize(session: ManagedSession, url: string, signal: AbortSignal): Promise<Home> {
  const state = new URL(url).searchParams.get('state');
  return new Promise((resolve, reject) => {
    let used = false;
    const server = createServer((req, res) => {
      const fail = () => res.writeHead(400).end('Invalid sign-in request.');
      if (req.method !== 'GET' || req.headers.host !== callback.host || used) return fail();
      let incoming: URL;
      try {
        incoming = new URL(req.url ?? '', callback);
      } catch {
        return fail();
      }
      if (
        incoming.origin !== callback.origin ||
        incoming.pathname !== callback.pathname ||
        !state ||
        incoming.searchParams.get('state') !== state
      )
        return fail();
      used = true;
      const code = incoming.searchParams.get('code');
      res.writeHead(200, {
        'Content-Type': 'text/plain; charset=utf-8',
        'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'none'",
        'Referrer-Policy': 'no-referrer',
        Connection: 'close',
      });
      res.end(
        code
          ? 'Return to Muster to finish signing in. You can close this tab.'
          : 'Sign-in cancelled. Return to Muster.'
      );
      stop();
      if (!code) return reject(new Error('Cancelled'));
      session.finish(state, code).then(resolve, reject);
    });
    const stop = () => {
      signal.removeEventListener('abort', cancel);
      clearTimeout(timer);
      server.close();
    };
    const cancel = () => {
      stop();
      reject(new Error('Sign-in ended'));
    };
    const timer = setTimeout(cancel, 180000);
    signal.addEventListener('abort', cancel, { once: true });
    server.once('error', cancel);
    server.listen(Number(callback.port), callback.hostname, () => {
      if (!signal.aborted) void shell.openExternal(url).catch(cancel);
    });
  });
}

/** The managed window never starts the personal runtime or exposes its IPC surface. */
let companion: BrowserWindow | undefined;
let retiring: BrowserWindow | undefined;
export function finishPersonalHandoff() {
  const previous = retiring;
  retiring = undefined;
  if (previous && !previous.isDestroyed()) previous.destroy();
}
export async function openEntry(userData: string, alongside = false): Promise<boolean> {
  if (companion && !companion.isDestroyed()) {
    companion.show();
    companion.focus();
    return false;
  }
  const modeFile = path.join(userData, 'workspace-mode');
  const mode = existsSync(modeFile) ? readFileSync(modeFile, 'utf8') : null;
  if (!alongside && !needsEntry(mode, existsSync(path.join(userData, 'agent-data', 'muster-agent.sqlite'))))
    return true;
  const entry = path.join(__dirname, '../enterprise/entry.html');
  const win = new BrowserWindow({
    title: 'Muster',
    width: 1024,
    height: 736,
    minWidth: 540,
    minHeight: 540,
    show: false,
    backgroundColor: '#151516',
    autoHideMenuBar: true,
    webPreferences: {
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      partition: 'persist:muster-entry',
      preload: path.join(__dirname, '../enterprise/preload.cjs'),
    },
  });
  if (alongside) companion = win;
  const session = new ManagedSession();
  const browser = new EnterpriseBrowser(win, async (workspace: string) => {
    const home = await session.call('home');
    const current = home.workspaces.find((w) => w.id === workspace);
    return { site_id: home.site_id, user: home.user, hosts: current?.browser ? current.browser_hosts : [] };
  });
  let pending: AbortController | undefined;
  let personal = false;
  let decide!: (personal: boolean) => void;
  const choice = new Promise<boolean>((resolve) => {
    decide = resolve;
  });
  function clear() {
    void browser.clear();
    pending?.abort();
    pending = undefined;
    session.clear();
  }
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_c, _p, reply) => reply(false));
  win.webContents.on('did-start-loading', clear);
  ipcMain.handle('muster:entry', async (event, op: string, args: Record<string, string> = {}) => {
    if (
      personal ||
      win.isDestroyed() ||
      event.sender !== win.webContents ||
      event.senderFrame !== win.webContents.mainFrame ||
      event.senderFrame.url !== pathToFileURL(entry).href
    )
      throw new Error('Invalid sender');
    try {
      if (op === 'alongside') return alongside;
      if (op === 'personal') {
        clear();
        if (!alongside) writeFileSync(modeFile, 'individual', { mode: 0o600 });
        personal = true;
        // Do not tear down the only renderer while it is still awaiting its
        // own IPC response. Retire it after the next window has painted.
        if (alongside) {
          setImmediate(() => {
            if (!win.isDestroyed()) win.close();
          });
        } else {
          win.hide();
          retiring = win;
          decide(true);
        }
        return;
      }
      if (op === 'clear') {
        clear();
        return;
      }
      if (op === 'signin') {
        clear();
        const request = (pending = new AbortController());
        const start = await session.begin(args.site);
        if (request.signal.aborted) return;
        const home = await authorize(session, start.url, request.signal);
        if (request.signal.aborted) return;
        if (!alongside) writeFileSync(modeFile, 'enterprise', { mode: 0o600 });
        win.show();
        win.focus();
        return home;
      }
      if (op === 'connect') {
        const result = await session.call('connect', args);
        await shell.openExternal(result.rows[0].url);
        return;
      }
      if (op === 'annotations' || op === 'annotate' || op === 'deleteAnnotation')
        return await session.call(op, args);
      if (op === 'localDrawing') {
        const allowed = async () =>
          (await session.call('home')).workspaces.some((w) => w.id === args.workspace && w.drawings && w.agent);
        if (!(await allowed())) throw Error('No drawing access');
        const choice = await dialog.showOpenDialog(win, {
          title: 'Open drawing',
          properties: ['openFile'],
          filters: [{ name: 'AutoCAD drawing', extensions: ['dwg', 'dxf'] }],
        });
        if (choice.canceled || !choice.filePaths[0]) return null;
        const drawing = await openLocalDrawing(choice.filePaths[0]);
        if (!(await allowed())) throw Error('Drawing access changed');
        return drawing;
      }
      if (op === 'captureList' || op === 'captureWindow') {
        const grant = (await session.call('home')).workspaces.find((w) => w.id === args.workspace);
        if (!grant?.files || !grant.agent) throw new Error('Window capture unavailable');
        if (op === 'captureList')
          return (await captureSources(desktopCapturer, win.getMediaSourceId())).filter(
            (s) => s.kind === 'window'
          );
        if (!args.id?.startsWith('window:') || args.id === win.getMediaSourceId())
          throw new Error('Choose a window');
        return (await captureSource(desktopCapturer, args.id)).dataUrl;
      }
      if (op === 'source') {
        const url = new URL(args.url);
        if (
          url.protocol !== 'https:' ||
          url.port ||
          url.username ||
          url.password ||
          !(
            ['mail.google.com', 'docs.google.com', 'drive.google.com'].includes(url.hostname) ||
            (url.hostname === 'github.com' &&
              /^\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/(issues|pull)\/[1-9][0-9]*$/.test(url.pathname) &&
              !url.search) ||
            (url.hostname === 'acc.autodesk.com' &&
              /^\/docs\/files\/projects\/[a-f0-9-]{36}$/.test(url.pathname) &&
              url.searchParams.has('folderUrn') &&
              url.searchParams.has('entityId'))
          )
        )
          throw new Error('Invalid link');
        return url.href;
      }
      if (op === 'connections' || op === 'search' || op === 'disconnect') return await session.call(op, args);
      if (op === 'openRecord') {
        return await session.recordURL(args);
      }
      if (op === 'browser') return await browser.run(args);
      if (op === 'drafts') return await session.call('listDrafts', args);
      if (
        op === 'loadDraft' ||
        op === 'saveDraft' ||
        op === 'draftHistory' ||
        op === 'attachments' ||
        op === 'drawing' ||
        op === 'mattermost_read' ||
        op === 'mattermost_send' ||
        op === 'inbox' ||
        op === 'mark'
      )
        return await session.call(op, args);
      if (op === 'saveDocument' || op === 'exportDraft') {
        const format = args.format;
        if (!['pdf', 'docx', 'xlsx', 'pptx'].includes(format)) throw new Error('Unsupported format');
        const selected = await dialog.showSaveDialog(win, {
          defaultPath: 'Muster draft.' + format,
          filters: [{ name: format.toUpperCase(), extensions: [format] }],
        });
        if (selected.canceled || !selected.filePath) return false;
        if (path.extname(selected.filePath).toLowerCase() !== '.' + format)
          throw new Error('File type mismatch');
        const result = await session.call(op === 'exportDraft' ? 'exportDraft' : 'document', args);
        const file = Buffer.from(result.rows[0].data, 'base64');
        if (
          !file.length ||
          file.length > 9 * 1024 * 1024 ||
          !(format === 'pdf'
            ? file.subarray(0, 5).toString() === '%PDF-'
            : file.subarray(0, 2).toString() === 'PK')
        )
          throw new Error('Invalid document');
        await writeFile(selected.filePath, file, { flag: 'wx', mode: 0o600 });
        return true;
      }
      if (
        op === 'update_record' ||
        op === 'prepare' ||
        op === 'record' ||
        op === 'records' ||
        op === 'document'
      )
        return await session.call(op, args);
      if (op === 'home') return await session.call('home');
      if (
        op === 'post' ||
        op === 'messages' ||
        op === 'cad_versions' ||
        op === 'access_version' ||
        op === 'chats' ||
        op === 'project' ||
        op === 'project_priority' ||
        op === 'orders' ||
        op === 'order' ||
        op === 'lessons' ||
        op === 'review' ||
        op === 'propose'
      )
        return await session.call(op, args);
    } catch {
      throw new Error('Unable to complete the request. Check your sign-in and workspace access.');
    }
    throw new Error('Unsupported request');
  });
  win.once('closed', () => {
    if (companion === win) companion = undefined;
    clear();
    ipcMain.removeHandler('muster:entry');
    decide(personal);
  });
  win.once('ready-to-show', () => win.show());
  try {
    await win.loadFile(entry);
  } catch (error) {
    if (!win.isDestroyed()) win.destroy();
    throw error;
  }
  return choice;
}
