/**
 * `mobile.*` (#326): phones paired with this computer (docs/mobile/DESIGN.md).
 *
 * - Keys, all in the OS-encrypted secret store: this computer's Noise static key (phones trust it) and its Ed25519 route key
 *   (the relay registers the route only for a signature over its own one-time challenge). Pairing is refused without secure
 *   storage, and a key that exists but can't be decrypted is refused, never silently replaced: `mobile.reset` rotates it.
 * - Pairing makes a one-time 32-byte code (5 minutes, one phone) shown as a muster://pair QR link. The phone runs Noise
 *   IKpsk1 with it; a valid first message makes the phone *pending*: both ends show the same 6-digit check code (from the
 *   handshake hash) and the owner adds the phone on the desktop (`mobile.pair.confirm`) or rejects it. Only then is it in the
 *   registry (read-only). A second phone using a taken code is told so. Wrong codes close their own connection only.
 * - Later sessions are Noise IK. A first message that does not decrypt closes with 4400; one from a key that is not paired
 *   closes with 4403 (revoked). A session counts as connected only after its first valid encrypted message.
 * - Handshakes time out after 10 s, and unauthenticated connections are capped.
 * - Requests go through bridge.ts (allowlist, access checked again right before each runtime command, slim wire types).
 *
 * Non-secret state is in dataDir/mobile/{config,devices}.json.
 *
 * Phone access is off until the phone app ships (`integrations.phoneAccess`, off by default): while it is off the relay link
 * and the same-network listener never start and the pairing commands refuse. Paired phones keep their records.
 */
import {randomUUID} from 'node:crypto';
import {chmodSync, mkdirSync, readFileSync, renameSync, writeFileSync} from 'node:fs';
import {homedir, hostname, networkInterfaces} from 'node:os';
import {join} from 'node:path';
import type {AgentEvent, Snapshot, TimelineItem} from '../../shared/protocol.ts';
import type {MobileDeviceView, MobileStatus} from '../../shared/domains/mobile-protocol.ts';
import {equalBytes, fromBase64, fromUtf8, toBase64, utf8} from '../../shared/mobile/bytes.ts';
import {checkCodeOf, keyFingerprint, MAX_PHONE_FRAME_BYTES, prologue, SecureChannel, MODE_BYTE, type ChannelMode} from '../../shared/mobile/channel.ts';
import {Handshake, type KeyPair} from '../../shared/mobile/noise.ts';
import {CLOSE, TERMINAL_BURST_BYTES, TERMINAL_BYTES_PER_SECOND, formatPairingLink, MOBILE_ACCESS, MOBILE_PROTOCOL_VERSION, MobileError, RELAY_NEEDS_TLS, relayUrlAllowed, type MobileAccess, type MobileEvent, type MobileFrame, type MobileItem, type PairRequest, type Welcome} from '../../shared/mobile/protocol.ts';
import {device} from '../../shared/device-noun.ts';
import {normalizeSettings} from '../../shared/domains/settings-protocol.ts';
import {activeSecretStore, openSecretStores, type SecretStore} from '../secret-store.ts';
import {handle, mobileChats, MobileItemMapper, needsList, pathScrubber, type PathScrub} from '../mobile/bridge.ts';
import {itemOps} from '../../shared/mobile/stream.ts';
import {generateRouteKey, nodeNoiseCrypto, signWithRouteKey, type RouteKey} from '../mobile/node-crypto.ts';
import {RelayLink} from '../mobile/relay-link.ts';
import {LanListener, lanHosts} from '../mobile/lan-listener.ts';
import {PhoneUploads} from '../mobile/uploads.ts';
import {phoneTerminalHost, type PhoneTerminalHost} from '../../shared/mobile/terminal-host.ts';
import type {DomainContext, DomainModule} from './types.ts';

/** Test seams: the secret store, and shorter or smaller limits. */
export const mobileSeams: {secrets?: () => SecretStore | undefined; pairingTtlMs?: number; handshakeTimeoutMs?: number; maxPendingSessions?: number;
  /** The hosts the LAN listener binds instead of this computer's private-network addresses ([] for none). */
  lanHosts?: string[];
  /** A lower cap on one phone's requests in flight, and a gate every request waits at (to hold them in flight). */
  maxRequestsInFlight?: number; requestGate?: Promise<void>;
  /** Awaited after upload.finish checked a file and before it is staged. */
  stageGate?: () => Promise<void>;
  /** Awaited by changes.keep and changes.undo after their reads and before the access check and the write (phase 5). */
  reviewGate?: () => Promise<void>;
  /** Awaited by the phase 6 writes (commit, switch, pull request) after their reads and before the access check. */
  writeGate?: () => Promise<void>;
  /** Stands between the phone bridge and the runtime's commands (a test answers the GitHub commands with it). */
  invoke?: (command: string, input: unknown, next: (command: string, input: unknown) => Promise<any>) => Promise<any>;
  /** Told how many characters the path scrubber reads (phase 4 cost receipts). */
  onScrub?: (chars: number) => void} = {};
/** Requests one phone may have in flight at once, over all its sessions; more are refused at once (phase 3). */
export const MAX_REQUESTS_IN_FLIGHT = 16;
/** How often the LAN listener follows the computer's addresses (a laptop changes networks). */
export const LAN_REFRESH_MS = 30_000;
export const PAIRING_TTL_MS = 5 * 60_000;
export const HANDSHAKE_TIMEOUT_MS = 10_000;
export const MAX_PENDING_SESSIONS = 32;
/** Failed pairing attempts allowed per minute; past it, attempts are refused until the minute passes (the pairing stays). */
export const PAIRING_ATTEMPTS_PER_MINUTE = 20;
const MAX_DEVICES = 20;
const KEY_SECRET = 'mobile-desktop-key', ROUTE_SECRET = 'mobile-route-key';
/** The route secret of the first build of #326; removed by reset. */
const LEGACY_ROUTE_SECRET = 'mobile-route-secret';

interface Device { id: string; name: string; platform: string; publicKey: string; access: MobileAccess; pairedAt: string; lastSeenAt: string | null }
interface Pending { session: Session; device: Device; checkCode: string; fingerprint: string }
interface Pairing { code: Uint8Array; link: string; expiresAt: number; pending: Pending | null; timer: ReturnType<typeof setTimeout> }
/** Where a phone's connection came in: the relay link or the LAN listener. Both carry the same base64 Noise messages. */
interface Transport { send(conn: number, data: string): void; closePhone(conn: number, code: number, reason: string): void }
interface Session {
  conn: number; via: Transport; deviceId: string | null; channel: SecureChannel | null; watching: string | null;
  /** A valid encrypted message arrived: only then is the phone shown as connected. */
  verified: boolean;
  /** Pairing: waits for the owner's confirmation; every request is refused meanwhile. */
  pending: boolean;
  sentChats: string; sentNeeds: string; queue: Promise<void>;
  /** Phase 3 delta stream of the watched chat: what the phone has of each item (null until chat.open read it; changes made
   *  meanwhile wait in `pending`) and the last delta's number. */
  stream: {chatId: string; seq: number; sent: Map<string, MobileItem> | null; pending: Array<[MobileItem[], Set<string> | null]>} | null;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The terminal this phone has open (phase 6): output waiting to go, what was skipped to keep up, and the send budget. */
  terminal?: TerminalFeed | null;
}
interface TerminalFeed { id: string; buffer: string; skipped: number; exited: boolean; tokens: number; at: number; timer?: ReturnType<typeof setTimeout> }
/** How often terminal output is coalesced into one event, and what is kept of it while the budget is spent. */
const TERMINAL_FLUSH_MS = 50, TERMINAL_KEEP = 16 * 1024, TERMINAL_MIN_SEND = 4096;
interface Identity { keys: KeyPair; route: RouteKey }

function readJson<T>(path: string, fallback: T): T { try { return JSON.parse(readFileSync(path, 'utf8')) as T; } catch { return fallback; } }
function writeJson(path: string, value: unknown): void {
  mkdirSync(join(path, '..'), {recursive: true, mode: 0o700});
  const temp = `${path}.${process.pid}.tmp`;
  writeFileSync(temp, JSON.stringify(value, null, 2), {mode: 0o600});
  renameSync(temp, path);
  try { chmodSync(path, 0o600); } catch { /* filesystems without modes */ }
}
const cleanName = (value: unknown, fallback: string) => typeof value === 'string' && value.trim() ? value.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 80) : fallback;
export const desktopName = (): string => cleanName(hostname().replace(/\.local$/i, ''), device().title);
const pair64 = (a: Uint8Array, b: Uint8Array) => `${toBase64(a, true)}.${toBase64(b, true)}`;
const unpair64 = (text: string | undefined) => { const [a, b] = (text ?? '').split('.'); return a && b ? [fromBase64(a), fromBase64(b)] as const : null; };

/** The refusal while phone access is off. */
export const PHONE_ACCESS_OFF = 'Phone access is off in this version of Muster.';

export function createMobileDomain(context: DomainContext): DomainModule {
  const crypto = nodeNoiseCrypto();
  /** Read from the saved settings file, so it holds from the first moment whatever order the domains start in. */
  const phoneAccessSetting = (): boolean => {
    try { return normalizeSettings((JSON.parse(readFileSync(join(context.dataDir, 'settings.json'), 'utf8')) as {values?: unknown}).values)['integrations.phoneAccess']; } catch { return false; }
  };
  let accessOn = phoneAccessSetting();
  const requireAccess = () => { if (!accessOn) throw new Error(PHONE_ACCESS_OFF); };
  const dir = join(context.dataDir, 'mobile');
  const configPath = join(dir, 'config.json'), devicesPath = join(dir, 'devices.json');
  /** `lan`: direct connections on the same network (on unless turned off); `lanPort`: kept so phones' saved addresses work after a restart. */
  let config = readJson<{relayUrl: string | null; directOnly?: boolean; lan?: boolean; lanPort?: number}>(configPath, {relayUrl: null});
  const saveConfig = () => writeJson(configPath, {version: 1, relayUrl: config.relayUrl, ...(config.directOnly ? {directOnly:true} : {}), ...(config.lan === false ? {lan: false} : {}), ...(config.lanPort ? {lanPort: config.lanPort} : {})});
  let devices = readJson<{devices: Device[]}>(devicesPath, {devices: []}).devices.filter(entry => entry && typeof entry.id === 'string' && typeof entry.publicKey === 'string');
  let pairing: Pairing | null = null;
  /** The last code a phone took, so a second phone using it is told "already used" instead of "wrong code". */
  let usedCode: {code: Uint8Array; until: number} | null = null;
  let failures: number[] = [];
  let link: RelayLink | null = null;
  let lan: LanListener | null = null;
  /** Settles once the LAN listener is bound (pairing waits for it, so the link carries its addresses). */
  let lanReady: Promise<void> = Promise.resolve();
  let lanRefresh: ReturnType<typeof setInterval> | undefined;
  let identityError: string | null = null;
  let disposed = false;
  const sessions = new Map<number, Session>();
  /** Each paired phone's uploads and unsent files, kept across its sessions (a phone reconnects while composing). */
  const uploads = new Map<string, PhoneUploads>();
  const uploadsFor = (deviceId: string) => { let entry = uploads.get(deviceId); if (!entry) { entry = new PhoneUploads(); uploads.set(deviceId, entry); } return entry; };
  /** A revoked or reset phone's open uploads go, and the files it staged but never sent are discarded. */
  const dropUploads = (deviceId: string) => {
    const entry = uploads.get(deviceId);
    if (!entry) return;
    uploads.delete(deviceId);
    for (const file of entry.unsent()) void context.invoke('attachments.discard', {chatId: file.chatId, id: file.id}).catch(() => undefined);
    entry.dispose();
  };
  const name = desktopName();
  /** Requests in flight per phone. */
  const inFlight = new Map<string, number>();
  /** Takes absolute paths out of what phones see, for the computer's current folders. Rebuilt when a snapshot shows the
   *  folders changed (not read per row: a snapshot per row was most of the phone link's cost while streaming). */
  let scrubbing: {key: string; scrub: PathScrub} | null = null;
  let mapper: MobileItemMapper | null = null;
  const scrubberFor = (folders: ReadonlyArray<{path: string; name: string}>): PathScrub => {
    const key = JSON.stringify(folders.map(folder => [folder.path, folder.name]));
    if (scrubbing?.key !== key) {
      const inner = pathScrubber(folders, homedir());
      const counted: PathScrub = text => { mobileSeams.onScrub?.(text.length); return inner(text); };
      counted.reach = inner.reach;
      scrubbing = {key, scrub: counted};
      mapper?.forget();
    }
    return scrubbing.scrub;
  };
  const scrub: PathScrub = text => (scrubbing?.scrub ?? scrubberFor(context.store.snapshot().folders))(text);
  const currentScrub = (): PathScrub => scrubbing?.scrub ?? scrubberFor(context.store.snapshot().folders);
  /** Rows mapped once per version, shared by every session (phase 4). */
  mapper = new MobileItemMapper(currentScrub);
  const secrets = (): SecretStore | undefined => mobileSeams.secrets ? mobileSeams.secrets() : openSecretStores().findLast(store => store.secureStorage()) ?? activeSecretStore();
  const secure = () => Boolean(secrets()?.secureStorage());
  const changed = () => { if (!disposed) context.emit({type: 'mobileChanged'}); };
  const saveDevices = () => writeJson(devicesPath, {version: 1, devices});
  const unreadable = () => `Muster can’t read the key phones trust from ${device().secretStore}, so it won’t make a new one over it (that would unpair every phone without telling you). If ${device().secretStoreShort} was reset or moved, use Reset phone access in Settings › Phone to start over.`;

  /** This computer's keys. `create` makes them when there are none; an entry that exists but can't be read always throws. */
  function identity(create: boolean): Identity | null {
    const store = secrets();
    if (!store?.secureStorage()) {
      if (!create) return null;
      throw new Error(`Secure storage is unavailable on ${device().the}, so a phone can't be paired: Muster keeps the key phones trust in ${device().secretStore}. On Linux, install and unlock a keyring, then try again.`);
    }
    const hasKey = store.status(KEY_SECRET).stored, hasRoute = store.status(ROUTE_SECRET).stored;
    if (hasKey || hasRoute) {
      const keys = unpair64(store.get(KEY_SECRET)), route = unpair64(store.get(ROUTE_SECRET));
      if (!keys || !route) throw new Error(unreadable());
      return {keys: {publicKey: keys[0], privateKey: keys[1]}, route: {publicKey: route[0], privateKey: route[1]}};
    }
    if (!create) return null;
    const keys = crypto.generateKeyPair(), route = generateRouteKey();
    store.set(KEY_SECRET, pair64(keys.publicKey, keys.privateKey));
    store.set(ROUTE_SECRET, pair64(route.publicKey, route.privateKey));
    return {keys, route};
  }
  /** Must match the relay's routeFor: hex of the first 16 bytes of sha256(route public key). */
  const routeOf = (publicKey: Uint8Array) => Array.from(crypto.sha256(publicKey).subarray(0, 16), byte => byte.toString(16).padStart(2, '0')).join('');

  function endPairing(reason: 'expired' | 'rejected' | 'cancelled' | 'used') {
    const current = pairing;
    if (!current) return;
    pairing = null;
    clearTimeout(current.timer);
    if (current.pending && reason !== 'used') drop(current.pending.session, CLOSE.pairingFailed, reason === 'rejected' ? 'rejected' : 'expired');
    changed();
  }
  const pairingOpen = () => { if (pairing && pairing.expiresAt <= Date.now()) endPairing('expired'); return pairing; };

  function status(): MobileStatus {
    const open = pairingOpen();
    const connected = new Set([...sessions.values()].filter(s => s.verified && s.deviceId && !s.pending).map(s => s.deviceId!));
    const views: MobileDeviceView[] = devices.map(d => ({id: d.id, name: d.name, platform: d.platform, fingerprint: keyFingerprint(crypto, fromBase64(d.publicKey)), access: d.access, pairedAt: d.pairedAt, lastSeenAt: d.lastSeenAt, connected: connected.has(d.id)}));
    const pending = open?.pending ? {name: open.pending.device.name, platform: open.pending.device.platform, checkCode: open.pending.checkCode, fingerprint: open.pending.fingerprint} : null;
    return {relayUrl: config.relayUrl, relay: link ? link.state : 'off', lan: {enabled: config.lan !== false, addresses: lan?.addresses ?? []}, relayError: identityError ?? link?.error ?? null, secureStorage: secure(), desktopName: name,
      pairing: open ? {expiresAt: new Date(open.expiresAt).toISOString(), pending} : null, devices: views};
  }

  /** Opens or closes the relay link: on while a relay is set and this computer has its keys. */
  function syncLink(): RelayLink | null {
    const want = accessOn && !!(config.relayUrl || (config.directOnly && config.lan !== false)) && !disposed;
    let id: Identity | null = null;
    identityError = null;
    if (want) { try { id = identity(false); } catch (error) { identityError = (error as Error).message; } }
    if (!want || !id) { stopLink(); return null; }
    if (!config.relayUrl) { startLan(id); return null; }
    if (link) return link;
    const route = id.route;
    const relay: RelayLink = new RelayLink(config.relayUrl!, nonce => ({key: toBase64(route.publicKey), sig: toBase64(signWithRouteKey(route, utf8(`muster-relay/1 register ${nonce}`)))}), {
      ...phones(() => relay),
      state: () => changed(),
    });
    link = relay;
    startLan(id);
    return link;
  }
  /** One phone connection's life, whichever way it came in: the same caps, timeout and session code for both. */
  function phones(via: () => Transport) {
    return {
      open: (conn: number) => {
        const limit = mobileSeams.maxPendingSessions ?? MAX_PENDING_SESSIONS;
        // Unauthenticated: no valid encrypted message yet. A replayed first message gets a handshake answer but never a
        // valid frame, so it counts here and times out like a stalled handshake (MUS-SPEC-23-10H).
        if ([...sessions.values()].filter(s => !s.verified).length >= limit) { via().closePhone(conn, CLOSE.busy, 'busy'); return; }
        const session: Session = {conn, via: via(), deviceId: null, channel: null, watching: null, verified: false, pending: false, sentChats: '', sentNeeds: '', queue: Promise.resolve(), timer: undefined, stream: null};
        session.timer = setTimeout(() => { if (!session.verified && !session.pending) drop(session, CLOSE.timeout, 'timeout'); }, mobileSeams.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS);
        session.timer.unref?.();
        sessions.set(conn, session);
      },
      data: (conn: number, data: string) => { const session = sessions.get(conn); if (session) session.queue = session.queue.then(() => receive(session, data)).catch(() => drop(session, CLOSE.badFrame, 'error')); },
      closed: (conn: number) => { const session = sessions.get(conn); if (session) forget(session); },
    };
  }
  /** Direct connections on the same network: on while phone access is on, unless turned off in Settings. */
  function startLan(id: Identity) {
    if (lan || !accessOn || config.lan === false || disposed) return;
    const hosts = () => mobileSeams.lanHosts ?? lanHosts(networkInterfaces());
    const listener: LanListener = new LanListener(routeOf(id.route.publicKey), phones(() => listener), {hosts: hosts(), port: config.lanPort ?? 0});
    lan = listener;
    lanReady = listener.start().then(() => {
      if (lan !== listener) return;
      if (listener.addresses.length && listener.port !== config.lanPort) { config.lanPort = listener.port; saveConfig(); }
      changed();
    }).catch(() => undefined);
    lanRefresh = setInterval(() => {
      if (lan !== listener) return;
      const before = listener.addresses.join();
      void listener.update(hosts()).then(() => { if (listener.addresses.join() !== before) changed(); }).catch(() => undefined);
    }, LAN_REFRESH_MS);
    lanRefresh.unref?.();
  }
  function stopLan() {
    const current = lan; lan = null;
    if (lanRefresh) clearInterval(lanRefresh);
    lanRefresh = undefined;
    if (!current) return;
    for (const session of [...sessions.values()]) if (session.via === current) forget(session);
    current.stop();
  }
  function stopLink() {
    const current = link; link = null;
    stopLan();
    for (const session of sessions.values()) clearTimeout(session.timer);
    sessions.clear();
    current?.stop();
  }
  /** The phone side went away: a pending pairing goes back to waiting for a phone. */
  function forget(session: Session) {
    if (!sessions.delete(session.conn)) return;
    clearTimeout(session.timer);
    clearTimeout(session.terminal?.timer);
    if (pairing?.pending?.session === session) pairing.pending = null;
    if (session.deviceId) changed();
  }
  function drop(session: Session, code: number, reason: string) {
    if (!sessions.has(session.conn)) return;
    forget(session);
    session.via.closePhone(session.conn, code, reason);
  }
  function send(session: Session, frame: MobileFrame) {
    if (!session.channel || sessions.get(session.conn) !== session) return;
    for (const message of session.channel.seal(frame)) session.via.send(session.conn, message);
  }
  const sendEvent = (session: Session, event: MobileEvent) => send(session, {t: 'evt', e: event});
  /** Rate limit on failed pairing attempts, across connections; the pairing itself is never ended by them. */
  const throttled = () => { const now = Date.now(); failures = failures.filter(at => now - at < 60_000); return failures.length >= PAIRING_ATTEMPTS_PER_MINUTE; };

  async function receive(session: Session, data: string): Promise<void> {
    if (session.channel) {
      let frame: MobileFrame | null;
      try { frame = session.channel.open(data); } catch { drop(session, CLOSE.badFrame, 'bad frame'); return; }
      if (!frame) return;
      if (!session.verified && !session.pending) {
        session.verified = true;
        clearTimeout(session.timer); session.timer = undefined;
        const entry = devices.find(d => d.id === session.deviceId);
        if (entry) { entry.lastSeenAt = new Date().toISOString(); saveDevices(); }
        changed();
      }
      if (frame.t !== 'req' || typeof frame.id !== 'number') return;
      const request = frame;
      // Requests run concurrently (a send must not wait behind a slow read); replies carry their id.
      // At most so many requests in flight per phone: a runaway or hostile client can't pile work onto the desktop.
      const phone = session.deviceId ?? `conn:${session.conn}`;
      const running = inFlight.get(phone) ?? 0;
      if (running >= (mobileSeams.maxRequestsInFlight ?? MAX_REQUESTS_IN_FLIGHT)) {
        send(session, {t: 'res', id: request.id, ok: false, e: {code: 'refused', message: 'Too many requests at once from this phone. Try again in a moment.'}});
        return;
      }
      inFlight.set(phone, running + 1);
      void (async () => {
        try {
          if (session.pending) throw new MobileError('pending', `Confirm the check code on ${device().your} first.`);
          if (mobileSeams.requestGate) await mobileSeams.requestGate;
          const result = await handle(bridgeFor(session), request.m, request.p);
          send(session, {t: 'res', id: request.id, ok: true, r: result});
        } catch (error) {
          const e = error instanceof MobileError ? error : new MobileError('failed', 'That did not work.');
          send(session, {t: 'res', id: request.id, ok: false, e: {code: e.code, message: e.message}});
        } finally {
          const left = (inFlight.get(phone) ?? 1) - 1;
          if (left > 0) inFlight.set(phone, left); else inFlight.delete(phone);
        }
      })();
      return;
    }
    // Handshake: [mode byte] + Noise message 1.
    let id: Identity | null = null;
    try { id = identity(false); } catch { /* reported by status */ }
    let bytes: Uint8Array;
    try { bytes = fromBase64(data); } catch { drop(session, CLOSE.badFrame, 'bad frame'); return; }
    const mode: ChannelMode | null = bytes[0] === MODE_BYTE.pair ? 'pair' : bytes[0] === MODE_BYTE.session ? 'session' : null;
    if (!id || !mode) { drop(session, CLOSE.badFrame, 'bad frame'); return; }
    if (mode === 'pair') return receivePairing(session, id, bytes.subarray(1));
    const noise = new Handshake(crypto, {pattern: 'IK', initiator: false, s: id.keys, prologue: prologue('session')});
    try { noise.readMessage(bytes.subarray(1)); } catch { drop(session, CLOSE.badFrame, 'bad frame'); return; }
    const phoneKey = noise.remoteStatic!;
    const entry = devices.find(d => equalBytes(fromBase64(d.publicKey), phoneKey));
    if (!entry) { drop(session, CLOSE.revoked, 'revoked'); return; }
    openSession(session, noise, entry, false);
  }

  function receivePairing(session: Session, id: Identity, message: Uint8Array): void {
    if (throttled()) { drop(session, CLOSE.busy, 'busy'); return; }
    const attempt = (code: Uint8Array) => {
      const noise = new Handshake(crypto, {pattern: 'IKpsk1', initiator: false, s: id.keys, psk: code, prologue: prologue('pair')});
      try { return {noise, payload: noise.readMessage(message)}; } catch { return null; }
    };
    const open = pairingOpen();
    const fresh = open ? attempt(open.code) : null;
    if (!fresh || !open || open.pending) {
      // A taken code (pending or already used) decrypts but is refused; anything else failed to decrypt.
      const taken = (open?.pending && fresh) || (usedCode && usedCode.until > Date.now() && attempt(usedCode.code));
      if (!taken) failures.push(Date.now());
      drop(session, CLOSE.pairingFailed, taken ? 'code-used' : 'pairing-failed');
      return;
    }
    if (devices.length >= MAX_DEVICES) { drop(session, CLOSE.pairingFailed, 'pairing-failed'); return; }
    let request: Partial<PairRequest> = {};
    try { request = JSON.parse(fromUtf8(fresh.payload)) as PairRequest; } catch { /* a nameless phone still pairs */ }
    const phoneKey = fresh.noise.remoteStatic!;
    const entry: Device = {id: randomUUID(), name: cleanName(request.name, 'Phone'), platform: cleanName(request.platform, 'unknown').slice(0, 20), publicKey: toBase64(phoneKey, true), access: 'read-only', pairedAt: new Date().toISOString(), lastSeenAt: null};
    session.pending = true;
    openSession(session, fresh.noise, entry, true);
    open.pending = {session, device: entry, checkCode: checkCodeOf(fresh.noise.handshakeHash), fingerprint: keyFingerprint(crypto, phoneKey)};
    changed();
  }

  function openSession(session: Session, noise: Handshake, entry: Device, pending: boolean) {
    const welcome: Welcome = {v: MOBILE_PROTOCOL_VERSION, desktopName: name, deviceId: entry.id, access: entry.access, ...(pending ? {pending: true} : {})};
    session.via.send(session.conn, toBase64(noise.writeMessage(utf8(JSON.stringify(welcome)))));
    const {send: out, receive: incoming} = noise.split();
    session.channel = new SecureChannel(out, incoming, MAX_PHONE_FRAME_BYTES);
    session.deviceId = entry.id;
    // A pairing waits for the owner; a session keeps its handshake timeout until its first valid encrypted message.
    if (pending) { clearTimeout(session.timer); session.timer = undefined; }
  }

  function bridgeFor(session: Session) {
    const seam = mobileSeams.invoke;
    return {
      invoke: (seam ? (command: string, input: unknown) => seam(command, input, context.invoke as never) : context.invoke) as DomainContext['invoke'],
      snapshot: () => context.invoke('app.snapshot', undefined),
      access: (): MobileAccess => devices.find(d => d.id === session.deviceId)?.access ?? 'read-only',
      alive: () => sessions.get(session.conn) === session && devices.some(d => d.id === session.deviceId),
      desktopName: name, deviceId: session.deviceId ?? '',
      lan: () => lan?.addresses ?? [],
      scrub,
      map: (item: TimelineItem) => mapper!.map(item),
      ...(mobileSeams.stageGate ? {beforeStage: mobileSeams.stageGate} : {}),
      ...(mobileSeams.reviewGate ? {beforeReview: mobileSeams.reviewGate} : {}),
      ...(mobileSeams.writeGate ? {beforeWrite: mobileSeams.writeGate} : {}),
      watchTerminal: (terminalId: string | null) => {
        clearTimeout(session.terminal?.timer);
        followTerminals();
        session.terminal = terminalId ? {id: terminalId, buffer: '', skipped: 0, exited: false, tokens: TERMINAL_BURST_BYTES, at: Date.now()} : null;
      },
      watching: () => session.watching,
      watch: (chatId: string | null, deltas?: boolean) => { session.watching = chatId; session.stream = chatId && deltas ? {chatId, seq: 0, sent: null, pending: []} : null; },
      streamFrom: (chatId: string, items: MobileItem[]): number => {
        const stream = session.stream;
        if (!stream || stream.chatId !== chatId) return 0;
        stream.sent = new Map(items.map(item => [item.id, item]));
        const base = stream.seq, waiting = stream.pending;
        stream.pending = [];
        for (const [batch, present] of waiting) streamTo(session, batch, present);
        return base;
      },
      ...(session.deviceId ? {uploads: uploadsFor(session.deviceId)} : {}),
    };
  }

  // Terminal output → the phone that has that terminal open (phase 6), coalesced and capped: a runaway terminal costs the
  // phone at most a burst and then a steady rate; the rest is skipped and counted.
  let terminalHost: PhoneTerminalHost | undefined, offTerminals: (() => void) | undefined;
  function followTerminals() {
    const host = phoneTerminalHost();
    if (host === terminalHost) return;
    offTerminals?.(); terminalHost = host;
    offTerminals = host?.subscribe(event => {
      if (disposed) return;
      for (const session of ready()) {
        const feed = session.terminal;
        if (!feed || feed.id !== event.id) continue;
        if (event.type === 'exit') feed.exited = true;
        else {
          feed.buffer += event.data;
          if (feed.buffer.length > TERMINAL_BURST_BYTES) { feed.skipped += feed.buffer.length - TERMINAL_KEEP; feed.buffer = feed.buffer.slice(-TERMINAL_KEEP); }
        }
        feed.timer ??= setTimeout(() => flushTerminal(session), TERMINAL_FLUSH_MS);
      }
    });
  }
  function flushTerminal(session: Session) {
    const feed = session.terminal;
    if (!feed) return;
    feed.timer = undefined;
    if (!sessions.has(session.conn)) return;
    const now = Date.now();
    feed.tokens = Math.min(TERMINAL_BURST_BYTES, feed.tokens + (now - feed.at) * TERMINAL_BYTES_PER_SECOND / 1000);
    feed.at = now;
    let allowed = Math.floor(feed.tokens);
    if (feed.buffer.length > allowed) {
      if (allowed < TERMINAL_MIN_SEND) {
        // Out of budget: keep the newest output and try again once some budget is back.
        if (feed.buffer.length > TERMINAL_KEEP) { feed.skipped += feed.buffer.length - TERMINAL_KEEP; feed.buffer = feed.buffer.slice(-TERMINAL_KEEP); }
        feed.timer = setTimeout(() => flushTerminal(session), 100);
        return;
      }
      feed.skipped += feed.buffer.length - allowed;
      feed.buffer = feed.buffer.slice(-allowed);
    }
    allowed = feed.buffer.length;
    if (!allowed && !feed.exited) return;
    sendEvent(session, {type: 'terminal', id: feed.id, data: scrub(feed.buffer), ...(feed.skipped ? {skipped: feed.skipped} : {}), ...(feed.exited ? {exited: true} : {})});
    feed.tokens -= allowed; feed.buffer = ''; feed.skipped = 0; feed.exited = false;
  }

  // Chat changes → open sessions.
  let lastAttention = '';
  /** Sessions that proved they hold the phone's keys (a replayed first message never does). */
  const ready = () => [...sessions.values()].filter(s => s.channel && s.verified && !s.pending);
  function fanOut(event: AgentEvent) {
    if (disposed) return;
    const live = ready();
    if (!live.length) return;
    if(event.type==='automationsChanged'){
      scheduleNeeds(context.store.snapshot());
      return;
    }
    if (event.type==='groupReply') {
      // Alert once at publication, never on history reads or reconciliation. No message body crosses here.
      const eligible=live.filter(session=>session.watching!==event.chatId);
      if(!eligible.length)return;
      void context.invoke('settings.get',{}).then(({values})=>{
        const runs=values['notifications.runs'],until=values['notifications.mutedUntil'];
        if(disposed||runs==='off'||(runs==='failures'&&!event.failed)||(until&&Date.parse(until)>Date.now()))return;
        const current=new Set(ready());
        for(const session of eligible)if(current.has(session)&&session.watching!==event.chatId){
          sendEvent(session,{type:'agentReply',chatId:event.chatId,itemId:event.itemId,agentName:scrub(event.agentName).slice(0,120)});
        }
      }).catch(()=>{});
      return;
    }
    if (event.type === 'snapshot') {
      scrubberFor(event.snapshot.folders);
      const chats = mobileChats(event.snapshot, scrub), json = JSON.stringify(chats);
      for (const session of live) if (session.sentChats !== json) { session.sentChats = json; sendEvent(session, {type: 'chats', chats}); }
      const attention = JSON.stringify(event.snapshot.attention ?? null);
      if (attention !== lastAttention) { lastAttention = attention; scheduleNeeds(event.snapshot); }
    } else if (event.type === 'timelinePatch' || event.type === 'timeline') {
      const watching = live.filter(session => session.watching === event.chatId);
      // Nobody has this chat open: nothing to map (phase 4).
      if (!watching.length) return;
      const items = event.type === 'timeline' ? event.items : event.patch.items;
      const revision = event.type === 'timelinePatch' ? event.patch.revision : 0;
      const mapped = items.slice(-200).map(item => mapper!.map(item));
      // A whole timeline (after Edit › Replace or Restore) can drop rows: the phone is told to remove them.
      const present = event.type === 'timeline' ? new Set(items.map(item => item.id)) : null;
      for (const session of watching) {
        if (session.stream?.chatId === event.chatId) streamTo(session, mapped, present);
        else sendEvent(session, {type: 'items', chatId: event.chatId, items: mapped, revision});
      }
    }
  }
  /** Sends only what changed since the phone last heard about these items, as the next numbered delta. */
  function streamTo(session: Session, items: MobileItem[], present: Set<string> | null = null) {
    const stream = session.stream;
    if (!stream) return;
    if (!stream.sent) { stream.pending.push([items, present]); return; }
    const removed = present ? [...stream.sent.keys()].filter(id => !present.has(id)) : [];
    for (const id of removed) stream.sent.delete(id);
    const ops = [...removed.map(id => ({remove: id})), ...itemOps(stream.sent, items)];
    if (ops.length) sendEvent(session, {type: 'delta', chatId: stream.chatId, seq: ++stream.seq, ops});
  }
  /** Every attention change is sent, in order (they are rare: a request appears or is answered), so the phone's feed never
   *  skips a state. */
  let needsQueue: Promise<void> = Promise.resolve();
  function scheduleNeeds(snapshot: Snapshot) {
    needsQueue = needsQueue.then(async () => {
      if (disposed) return;
      const needs = await needsList(context.invoke, snapshot, scrub);
      const json = JSON.stringify(needs);
      for (const session of ready()) if (session.sentNeeds !== json) { session.sentNeeds = json; sendEvent(session, {type: 'needs', needs}); }
    }).catch(() => undefined);
  }
  const offEvents = context.hooks.onAgentEvent?.(fanOut);
  const offAssistant=context.hooks.onRunSettled(({chat,status})=>{
    if(disposed||!chat.assistant||chat.archived||status!=='completed'||!ready().length)return;
    const reply=context.store.lastTurnItems(chat.id).findLast(item=>item.kind==='assistant'&&item.text.trim());
    if(!reply)return;
    fanOut({type:'groupReply',chatId:chat.id,itemId:reply.id,agentName:chat.title,failed:false});
  });

  // A computer with paired phones reconnects to the relay on start (only while phone access is on).
  syncLink();
  // Turning phone access on opens the link; turning it off ends pairing and closes every connection.
  const offSettings = context.hooks.onCommand?.(({command}) => {
    if (command !== 'settings.set' && command !== 'settings.reset' && command !== 'settings.import') return;
    const next = phoneAccessSetting();
    if (next === accessOn) return;
    accessOn = next;
    if (!next) { endPairing('cancelled'); for (const session of [...sessions.values()]) drop(session, CLOSE.gone, 'closed'); stopLink(); }
    else syncLink();
    changed();
  });

  const byId = (value: unknown): Device => {
    const found = devices.find(d => d.id === value);
    if (!found) throw new Error('That phone is not paired with this computer.');
    return found;
  };
  const time = (iso: string) => new Date(iso).toLocaleTimeString(undefined, {hour: '2-digit', minute: '2-digit'});
  return {
    handlers: {
      'mobile.status': () => status(),
      'mobile.relay.set': input => {
        requireAccess();
        const url = input.url === null || input.url === '' ? null : String(input.url ?? '').trim().replace(/\/+$/, '');
        if (url !== null && !relayUrlAllowed(url)) throw new Error(/^ws:\/\//.test(url) ? RELAY_NEEDS_TLS : 'Enter the relay address as wss:// followed by its host.');
        endPairing('cancelled');
        config = {...config, relayUrl: url, directOnly:false};
        saveConfig();
        stopLink(); syncLink();
        changed();
        return status();
      },
      'mobile.pair.start': async input => {
        requireAccess();
        if (!config.relayUrl && config.lan === false) throw new Error('Enable same-network access or set up a relay first.');
        const id = identity(true)!;
        endPairing('cancelled');
        if (!config.relayUrl) {
          config.directOnly = true;
          saveConfig();
        }
        const current = syncLink();
        const listener = lan;
        await lanReady;
        requireAccess();
        if (disposed || listener !== lan || current !== link) throw new Error('Phone settings changed. Try pairing again.');
        const addresses = lan?.addresses ?? [];
        const local = !current || input?.sameNetworkOnly === true;
        if (!addresses.length && local) throw new Error('Join the same Wi-Fi network as your phone or configure a relay.');
        if (current && !local) await current.ready();
        requireAccess();
        if (disposed || listener !== lan || current !== link) throw new Error('Phone settings changed. Try pairing again.');
        endPairing('cancelled');
        const code = crypto.randomBytes(32);
        const ttl = mobileSeams.pairingTtlMs ?? PAIRING_TTL_MS, expiresAt = Date.now() + ttl;
        const text = formatPairingLink({relayUrl: local ? `ws://${addresses[0]}` : config.relayUrl!, lan:addresses, route: routeOf(id.route.publicKey), desktopKey: toBase64(id.keys.publicKey, true), code: toBase64(code, true), desktopName: name});
        const timer = setTimeout(() => { if (pairing?.code === code) endPairing('expired'); }, ttl + 50);
        timer.unref?.();
        pairing = {code, link: text, expiresAt, pending: null, timer};
        changed();
        return {link: text, expiresAt: new Date(expiresAt).toISOString()};
      },
      /** The QR panel's own read of the link (mobile.status never carries it). */
      'mobile.pair.link': () => { const open = pairingOpen(); return open ? {link: open.link, expiresAt: new Date(open.expiresAt).toISOString()} : null; },
      'mobile.pair.confirm': input => {
        requireAccess();
        const open = pairingOpen();
        const pending = open?.pending;
        if (!open || !pending) throw new Error('No phone is waiting to be added.');
        if (input.checkCode !== pending.checkCode) throw new Error('That is not the check code this phone showed. Reject it if you are not sure.');
        if (!sessions.has(pending.session.conn)) throw new Error('The phone disconnected before it was added. Pair it again.');
        devices = [...devices.filter(d => d.publicKey !== pending.device.publicKey), pending.device];
        pending.device.lastSeenAt = new Date().toISOString();
        saveDevices();
        usedCode = {code: open.code, until: open.expiresAt};
        pending.session.pending = false;
        endPairing('used');
        sendEvent(pending.session, {type: 'paired'});
        context.emit({type: 'notice', message: `A phone named ${pending.device.name} paired at ${time(pending.device.pairedAt)}. If that wasn’t you, revoke it in Settings › Phone.`});
        changed();
        return status();
      },
      'mobile.pair.reject': () => { if (pairing?.pending) usedCode = {code: pairing.code, until: pairing.expiresAt}; endPairing('rejected'); return status(); },
      'mobile.pair.cancel': () => { endPairing('cancelled'); return status(); },
      /** Direct connections on the same network. Off closes the listener and its sessions; phones then use the relay. */
      'mobile.lan.set': async input => {
        requireAccess();
        if (typeof input.enabled !== 'boolean') throw new Error('Choose on or off.');
        config = {...config, lan: input.enabled};
        saveConfig();
        if (!input.enabled) { endPairing('cancelled'); stopLan(); }
        else { let id: Identity | null = null; try { id = link || config.directOnly ? identity(false) : null; } catch { /* reported by status */ } if (id) startLan(id); await lanReady; }
        changed();
        return status();
      },
      'mobile.devices.revoke': input => {
        const target = byId(input.id);
        devices = devices.filter(d => d.id !== target.id);
        saveDevices();
        for (const session of [...sessions.values()]) if (session.deviceId === target.id) drop(session, CLOSE.revoked, 'revoked');
        dropUploads(target.id);
        changed();
        return status();
      },
      'mobile.devices.setAccess': input => {
        requireAccess();
        const target = byId(input.id);
        if (!(MOBILE_ACCESS as readonly unknown[]).includes(input.access)) throw new Error('Access must be read-only or act.');
        target.access = input.access as MobileAccess;
        saveDevices();
        for (const session of sessions.values()) if (session.deviceId === target.id && session.channel && !session.pending) sendEvent(session, {type: 'access', access: target.access});
        changed();
        return status();
      },
      /** Deliberately new keys and route: every phone is unpaired and must pair again. */
      'mobile.reset': () => {
        endPairing('cancelled');
        for (const session of [...sessions.values()]) drop(session, CLOSE.revoked, 'revoked');
        stopLink();
        for (const deviceId of [...uploads.keys()]) dropUploads(deviceId);
        devices = []; saveDevices();
        usedCode = null; failures = [];
        const store = secrets();
        for (const entry of [KEY_SECRET, ROUTE_SECRET, LEGACY_ROUTE_SECRET]) store?.clear(entry);
        if (store?.secureStorage()) identity(true);
        syncLink();
        changed();
        return status();
      },
    },
    dispose() {
      disposed = true;
      offEvents?.(); offAssistant(); offSettings?.();
      if (pairing) clearTimeout(pairing.timer);
      for (const session of [...sessions.values()]) drop(session, CLOSE.gone, 'closed');
      stopLink();
      offTerminals?.();
      for (const entry of uploads.values()) entry.dispose();
      uploads.clear();
    },
  };
}
