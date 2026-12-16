/** Remote pages receive none of this bridge. Only the local app renderer may invoke it. */
export interface BrowserBounds {x:number; y:number; width:number; height:number}
export interface BrowserOwner {owner:string}
/** A mount lease prevents stale renderer geometry from reviving a hidden surface. */
export interface BrowserSurface extends BrowserOwner {surfaceId:string}
export type BrowserViewport='fill'|'mobile'|'tablet'|'desktop';
/** CSS widths the page is laid out at; 'fill' follows the panel. */
export const BROWSER_VIEWPORTS:Record<Exclude<BrowserViewport,'fill'>,{width:number;label:string}>={mobile:{width:390,label:'Mobile · 390'},tablet:{width:820,label:'Tablet · 820'},desktop:{width:1280,label:'Desktop · 1280'}};
export type BrowserConsoleLevel='debug'|'info'|'warning'|'error'|'network';
export interface BrowserConsoleEntry {level:BrowserConsoleLevel; message:string; source:string; line:number; at:number}
/** A download waits for an explicit choice; nothing is written to Downloads until Save. */
export interface BrowserDownload {id:string; filename:string; totalBytes:number; receivedBytes:number; state:'pending'|'saving'|'saved'|'cancelled'|'failed'; savedName?:string}
export interface BrowserPickedElement {url:string; selector:string; tag:string; outerHTML:string; truncated:boolean; text:string; rect:BrowserBounds}
export interface BrowserCapture {dataUrl:string; width:number; height:number; url:string; title:string}
export interface BrowserProfile {id:string; label:string; tabs:number}
export interface BrowserState extends BrowserOwner {
  localInputActive?:boolean;
  profileId:string;
  revision:number;
  url:string;
  title:string;
  /** data: URL (the app CSP loads no remote images). */
  favicon?:string;
  loading:boolean;
  canGoBack:boolean;
  canGoForward:boolean;
  visible:boolean;
  viewport:BrowserViewport;
  /** Messages logged since the last clear; it keeps rising past the 200 entries kept, so the drawer knows to refresh. */
  consoleCount:number;
  consoleErrors:number;
  error?:string;
  /** The main frame failed to load (a dev server that is down, DNS, refused): the tab shows the unreachable page. */
  loadError?:{url:string; code:number; description:string};
  /** Main-frame TLS failure; never bypassed in-app. */
  certificateError?:{url:string; code:string};
  notice?:string;
  download?:BrowserDownload;
  /** A user-initiated sign-in pop-up shown over the page until it returns to the opener. */
  popup?:{url:string; title:string};
}
/** #843: a saved login offered by the key menu. Never carries the password. */
export interface BrowserLogin {id:string; vault:string; title:string; username:string; site:string}
export interface BrowserLogins {manager:'1password'; available:boolean; logins:BrowserLogin[]; message?:string}
export interface BrowserFillResult {title:string; filled:'login'|'username'|'password'}
/** #911: a Chrome profile whose sign-ins can be copied into the in-app browser. Never carries a cookie or a folder path. */
export interface BrowserChromeProfile {id:string; name:string; email?:string; imported?:{at:number; sites:number; cookies:number}}
export interface BrowserChromeStatus {available:boolean; reason?:string; profiles:BrowserChromeProfile[]}
export interface BrowserChromeImport {profileId:string; cookies:number; sites:number; skipped:number; undecryptable:number}
export type BrowserEvent = {type:'browserState'; state:BrowserState} | {type:'browserClosed'; owner:string};
export interface BrowserCommands {
  'browser.open': {input:BrowserSurface & {profileId:string; url?:string}; output:BrowserState};
  'browser.navigate': {input:BrowserOwner & {url:string}; output:BrowserState};
  'browser.back': {input:BrowserOwner; output:BrowserState};
  'browser.forward': {input:BrowserOwner; output:BrowserState};
  'browser.reload': {input:BrowserOwner; output:BrowserState};
  'browser.stop': {input:BrowserOwner; output:BrowserState};
  'browser.status': {input:BrowserOwner; output:BrowserState};
  'browser.position': {input:BrowserSurface & {bounds:BrowserBounds}; output:void};
  'browser.hide': {input:BrowserSurface; output:void};
  'browser.close': {input:BrowserOwner; output:void};
  /** Drops the page without a browserClosed event so the tab can reopen under another profile. */
  'browser.release': {input:BrowserOwner; output:void};
  'browser.openExternal': {input:BrowserOwner; output:void};
  'browser.console': {input:BrowserOwner & {clear?:boolean}; output:BrowserConsoleEntry[]};
  'browser.setViewport': {input:BrowserOwner & {preset:BrowserViewport}; output:BrowserState};
  /** select:true lets the user drag a region on the page first; null when they cancel. */
  'browser.capture': {input:BrowserOwner & {rect?:BrowserBounds; select?:boolean}; output:BrowserCapture|null};
  'browser.pickElement': {input:BrowserOwner; output:BrowserPickedElement|null};
  'browser.cancelPick': {input:BrowserOwner; output:void};
  'browser.profiles': {input:void; output:BrowserProfile[]};
  'browser.clearData': {input:{profileId:string}; output:void};
  'browser.download': {input:BrowserOwner & {id:string; action:'save'|'cancel'|'reveal'|'dismiss'}; output:BrowserState};
  'browser.closePopup': {input:BrowserOwner; output:BrowserState};
  /** #843: the person's own password manager; filling is a user action only, never an agent tool. */
  'browser.passwords': {input:BrowserOwner; output:BrowserLogins};
  'browser.fillLogin': {input:BrowserOwner & {id:string; vault:string}; output:BrowserFillResult};
  /** #911: the Chrome profiles on this computer and what was copied from each. Reads no cookie. */
  'browser.signins': {input:void; output:BrowserChromeStatus};
  /** #911: copy one Chrome profile's sign-ins into its own store. macOS asks the person to allow the read. */
  'browser.importSignins': {input:{profileId:string}; output:BrowserChromeImport};
  /** #911: the store whose copied sign-in fits a page, or null when none does. `used` is the store the person chose for this page, so it wins the next time two stores fit it. */
  'browser.routeSignin': {input:{url:string; used?:string}; output:{profileId:string|null}};
}
export const BROWSER_COMMANDS = {'browser.open':true, 'browser.navigate':true, 'browser.back':true, 'browser.forward':true, 'browser.reload':true, 'browser.stop':true, 'browser.status':true, 'browser.position':true, 'browser.hide':true, 'browser.close':true, 'browser.release':true, 'browser.openExternal':true, 'browser.console':true, 'browser.setViewport':true, 'browser.capture':true, 'browser.pickElement':true, 'browser.cancelPick':true, 'browser.profiles':true, 'browser.clearData':true, 'browser.download':true, 'browser.closePopup':true, 'browser.passwords':true, 'browser.fillLogin':true, 'browser.signins':true, 'browser.importSignins':true, 'browser.routeSignin':true} as const satisfies Record<keyof BrowserCommands, true>;

/** No filesystem, script, custom protocol, embedded credentials, or opaque URL. */
export function browserURL(value:unknown):string {
  if(typeof value!=='string' || !value.trim() || value.length>8192 || /[\u0000-\u001f\u007f]/.test(value)) throw new Error('Enter an HTTP or HTTPS address.');
  if(value.trim()==='about:blank') return 'about:blank';
  let url:URL;
  try {url=new URL(value.trim());} catch {throw new Error('Enter a complete HTTP or HTTPS address.');}
  if(!['http:','https:'].includes(url.protocol) || !url.hostname || url.username || url.password) throw new Error('Only HTTP and HTTPS addresses without embedded credentials are supported.');
  return url.href;
}

/** Address-bar convenience, not a search provider or navigation authority. */
export function browserAddress(value:string):string {
  const address=value.trim();
  if(/^(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:\/|$)/i.test(address)) return browserURL(`http://${address}`);
  const hostWithPort=/^[^\s/:]+:\d+(?:\/|$)/.test(address);
  return browserURL(!hostWithPort && /^[a-z][a-z\d+.-]*:/i.test(address) ? address : `https://${address}`);
}

/** A scoped profile keeps one folder's or Project's sign-ins away from every other scope.
 * Project wins over folder: a Project spans folders and is the identity the user works in. */
export function browserScopeProfile(scope:{id?:string;assistant?:boolean;folderId?:string|null; projectId?:string|null}|null|undefined):string {
  const id=(prefix:string,value:string)=>`${prefix}-${value.replace(/[^a-zA-Z0-9_-]/g,'_')}`.slice(0,64);
  // Identity never follows a rename, model switch or a shared project folder.
  // Reject an invalid ID rather than sanitizing two private identities into one.
  if(scope?.assistant){
    if(!scope.id||!/^[a-zA-Z0-9_-]{1,54}$/.test(scope.id))throw Error('Invalid private agent profile.');
    return 'assistant-'+scope.id;
  }
  if(scope?.projectId) return id('project',scope.projectId);
  if(scope?.folderId) return id('folder',scope.folderId);
  return 'personal';
}

/** A sub-agent's (or a parallel agent's) own browser session within a chat. */
export const AGENT_BROWSER_SESSION=/^[a-zA-Z0-9_-]{1,32}$/;
/** RUN-X1: the agent's browser tab for a chat. Main creates it under this owner and the right pane adopts it under the
 * same owner, so the pane always shows the page the agent drives. A session key gives a parallel agent its own tab. */
export function agentBrowserOwner(chatId:string,session?:string):string {
  const key=session && AGENT_BROWSER_SESSION.test(session)?session:'';
  const plain=`agent-${chatId}${key?`--${key}`:''}`;
  if(plain.length<=128) return `browser:${plain}`;
  // Too long for a tab identity: a stable short hash (FNV-1a, two seeds) keeps it unique per chat and session.
  const hash=(seed:number)=>{let h=seed>>>0;for(const ch of `${chatId}\0${key}`){h^=ch.charCodeAt(0);h=Math.imul(h,16777619)>>>0;}return h.toString(36);};
  return `browser:agent-${chatId.slice(0,96).replace(/-+$/,'')}-${hash(2166136261)}${hash(0x811c9dc4)}`;
}
