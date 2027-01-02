import { wireFrontend } from '../frontend-host.ts';
import { WorkComputer } from './work-computer.ts';
import { WorkControl } from './work-control.ts';
import { unpackedPath } from '../../runtime/unpacked-path.ts';
import { choosePersonalSkill } from './personal-skill.ts';
import { drawingSource, openLocalDrawing } from './cad.ts';
import { EnterpriseBrowser } from './browser.ts';
import { captureSource, captureSources } from '../computer-capture.ts';
import { desktopCapturer, BrowserWindow, ipcMain, shell, dialog } from 'electron';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { ManagedSession, ManagedChatError, SignInError, listen, needsEntry, type Home } from './session.ts';

/** Opens the sign-in page once per user action; a blocked launch keeps the pending sign-in so the user can retry. */
async function launch(url: string) {
  try {
    await shell.openExternal(url);
    return true;
  } catch {
    return false;
  }
}

/** The managed window never starts the personal runtime or exposes its IPC surface. */
let companion: BrowserWindow | undefined;
let retiring: BrowserWindow | undefined;
export function newOrganisationChat(search = false) {
  if (!companion || companion.isDestroyed() || !companion.isFocused()) return false;
  companion.webContents.send(search ? 'muster:work-search' : 'muster:work-new-chat');
  return true;
}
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
  let selectedWorkspace='';
  async function context(){
    if(!selectedWorkspace)throw Error('Sign in and choose a workspace first.');
    const home=await session.call('home');
    const work=home.workspaces.find(w=>w.id===selectedWorkspace&&w.agent);
    if(!work)throw Error('Access changed.');
    return {home,work};
  }
  const frontend=wireFrontend(win,{
    mode:'enterprise',
    authorization:async()=>{
      const {home,work}=await context();
      return {identity:JSON.stringify([home.site_id,home.user,work.id,home.version]),digest:home.frontend?.digest,name:home.frontend?.name};
    },
    snapshot:async()=>{
      const {home,work}=await context();
      const args={workspace:work.id};
      const chats=await session.call('chats',args);
      const tasks=work.projects?(await session.call('project',args)).rows.slice(1):
        (await session.call('implementationTasks',args).catch(()=>undefined))?.rows??[];
      return {mode:'enterprise',name:home.labels?.app||'Muster',workspace:work.name,
        chats:chats.rows.filter(r=>r.archived!=='1').map(r=>({id:r.id,title:r.title,updated:r.updated})),
        tasks:tasks.map(t=>({id:t.id,title:t.title,status:t.status})),
        agents:[{id:work.id,name:work.agent_name}]};
    },
    openChat:async id=>win.webContents.send('muster:work-open-chat',id),
    newChat:async()=>win.webContents.send('muster:work-new-chat')
  });
  const computer = new WorkControl(new WorkComputer(async workspace=>{
    const home=await session.call('home');
    const work=home.workspaces.find(item=>item.id===workspace);
    const granted=work?.agent && work.chat_access==='full' && (await session.call('skills',{workspace})).computer_use;
    return {site_id:home.site_id,user:home.user,allowed:granted===true};
  },unpackedPath(path.join(__dirname,'muster-computer')),win),session);
  const browser = new EnterpriseBrowser(win, async (workspace: string) => {
    const home = await session.call('home');
    const current = home.workspaces.find((w) => w.id === workspace);
    const extras=current?.agent ? await session.call('skills',{workspace}).catch(()=>undefined) : undefined;
    return { site_id: home.site_id, user: home.user, publicWeb: extras?.public_web===true, agent: current?.agent === true, hosts: current?.browser ? current.browser_hosts : [] };
  });
  let pending: AbortController | undefined;
  let waiting: Promise<Home> | undefined;
  let personal = false;
  let decide!: (personal: boolean) => void;
  const choice = new Promise<boolean>((resolve) => {
    decide = resolve;
  });
  function clear() {
    selectedWorkspace='';
    frontend.restore();
    computer.clear();
    void browser.clear();
    pending?.abort();
    pending = undefined;
    waiting = undefined;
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
      if (op==='workContext'){
        const id=typeof args.workspace==='string' ? args.workspace : '';
        if(selectedWorkspace!==id){frontend.restore();selectedWorkspace=id;}
        return;
      }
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
        if (request.signal.aborted) throw new SignInError('ended', 'Sign-in ended. Start again when you are ready.');
        const { done } = await listen(session, start.url, request.signal);
        waiting = done;
        void done.catch(() => undefined);
        return { origin: start.origin, opened: !request.signal.aborted && (await launch(start.url)) };
      }
      if (op === 'reopen') {
        const current = session.pendingSignIn();
        if (!current || !pending || pending.signal.aborted)
          throw new SignInError('ended', 'This sign-in is no longer waiting. Start again.');
        return { origin: current.origin, opened: await launch(current.url) };
      }
      if (op === 'complete') {
        const request = pending,
          done = waiting;
        if (!request || !done) throw new SignInError('ended', 'This sign-in is no longer waiting. Start again.');
        const home = await done;
        if (request.signal.aborted || request !== pending) return;
        waiting = undefined;
        if (!alongside) writeFileSync(modeFile, 'enterprise', { mode: 0o600 });
        win.show();
        win.focus();
        return home;
      }
      if (op === 'openPullRequest') {
        // A merge approval card links to its pull request. Only a plain GitHub pull request URL opens.
        const url = typeof args?.url === 'string' ? args.url : '';
        if (!/^https:\/\/github\.com\/[A-Za-z0-9-]+\/[A-Za-z0-9._-]+\/pull\/\d{1,9}$/.test(url)) throw new Error('Unsupported link');
        await shell.openExternal(url);
        return;
      }
      if (op === 'connect') {
        const result = await session.call('connect', args);
        await shell.openExternal(result.rows[0].url);
        return;
      }
      if (op === 'annotations' || op === 'annotate' || op === 'deleteAnnotation')
        return await session.call(op, args);
      if (op === 'personalSkill') {
        const {workspace,kind} = args;
        if (!workspace || (kind !== 'skill' && kind !== 'plugin')) throw Error('Invalid skill');
        const owner = await session.call('home');
        const permitted = async () => {
          if (win.isDestroyed() || win.webContents.isDestroyed() || event.senderFrame !== win.webContents.mainFrame) return false;
          const home = await session.call('home');
          if (home.site_id!==owner.site_id || home.user!==owner.user || !home.workspaces.some(w=>w.id===workspace&&w.agent)) return false;
          const result=await session.call('skills',{workspace});
          return kind==='skill' ? result.personal_skills===true : result.personal_plugins===true;
        };
        return await choosePersonalSkill(win,kind,permitted);
      }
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
      if (op === 'recordDrawing') {
        // A DXF or DWG attached to an ERP record, opened in the CAD pane. The site checks record access and the file.
        const result = await session.call('drawing', { workspace: args.workspace, doctype: args.doctype, record: args.record, attachment: args.attachment, page: '1' });
        const row = result.rows[0];
        if (!row?.data || !/\.(dwg|dxf)$/i.test(row.title)) throw Error('Drawing unavailable');
        return await drawingSource(row.title, Buffer.from(row.data, 'base64'));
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
            session.isMailboxLink(url) ||
            (/^[a-z0-9-]+\.atlassian\.net$/.test(url.hostname) && !url.search && !url.hash &&
              /^\/(?:browse\/[A-Z][A-Z0-9_]+-[0-9]+|wiki\/spaces\/[A-Za-z0-9_-]+\/pages\/[0-9]+|wiki\/pages\/[0-9]+)$/.test(url.pathname)) ||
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
      if (op === 'createResident' || op === 'changeResident') return await session.call(op, args);
      if (op === 'residentTurns' || op === 'residentSend') return await session.call(op, args);
      if (op === 'openRecord') {
        return await session.recordURL(args);
      }
      if (op === 'nativeFlow') return await session.nativeFlow(args);
      if (op === 'post') {
        const result=await session.call('post',args);
        if (result.device_tool?.action==='computer') {
          computer.offer(args.workspace,args.conversation,args.request_id,result.device_tool.target,result.device_tool.task);
        }
        return result;
      }
      if (op === 'workComputer') return await computer.run(args);
      if (op === 'browser') return await browser.run(args);
      if (op === 'drafts') return await session.call('listDrafts', args);
      if (
        op === 'fileReview' ||
        op === 'loadDraft' ||
        op === 'saveDraft' ||
        op === 'draftHistory' ||
        op === 'attachments' ||
        op === 'drawing' ||
        op === 'mattermost_read' ||
        op === 'mattermost_send' ||
        op === 'inbox' ||
        op === 'inbox_task' ||
        op === 'project_run' ||
        op === 'project_room' ||
        op === 'project_direct' ||
        op === 'skills' ||
        op === 'flow_catalog' ||
        op === 'implementationTasks' ||
        op === 'flow_pending' ||
        op === 'flow_decide' ||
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
        op === 'messages' ||
        op === 'cad_versions' ||
        op === 'access_version' ||
        op === 'chat_action' ||
        op === 'chats' ||
        op === 'project' ||
        op === 'project_messages' || op === 'project_message' || op === 'project_catalog' || op==='project_create' || op === 'project_priority' ||
        op === 'orders' ||
        op === 'order' ||
        op === 'lessons' ||
        op === 'review' ||
        op === 'propose'
      )
        return await session.call(op, args);
    } catch (error) {
      if (error instanceof SignInError || error instanceof ManagedChatError) throw new Error(error.message);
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
