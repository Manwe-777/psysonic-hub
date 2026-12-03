// Network speakers (UPnP/DLNA renderers such as WiiM) as players on the hub. Off until the music
// server login is entered on the web page's Settings. Then the hub finds the speakers on the local
// network and each one joins as a player; playing to one is handled by the hub (see player.ts).
import crypto from 'node:crypto';
import dgram from 'node:dgram';
import dns from 'node:dns';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

import type { SpeakerConnection, SpeakerStatus } from '../../shared/protocol.ts';
import type { createHub } from '../core.ts';
import type { createLibrary } from '../library.ts';
import { hostState } from './hosts.ts';
import { createSpeakerPlayer, type SpeakerPlayer } from './player.ts';
import { createDiscovery, type Found } from './ssdp.ts';
import type { Streams } from './streams.ts';
import { createSubsonic, type Subsonic, SubsonicError } from './subsonic.ts';
import { createRenderer, fetchDescription, type RendererInfo, speakerLabel } from './upnp.ts';

type Json = Record<string, unknown>;

export interface SpeakerSettings {
  enabled: boolean;
  /** The music server as the hub reaches it. */
  url: string;
  user: string;
  password: string;
  /** The server address the Psysonic apps use, when it differs (handoffs compare both). */
  appUrl: string;
  /** The hub as the speakers reach it, when the automatic address is wrong (e.g. inside Docker). */
  hubUrl: string;
  /** Speakers to look for directly: an IP address or host name, or the link to a device description. */
  hosts: string[];
}

const EMPTY: SpeakerSettings = { enabled: false, url: '', user: '', password: '', appUrl: '', hubUrl: '', hosts: [] };
const SEARCH_MS = 30_000;
const GONE_AFTER_MS = 3 * 60_000; // not seen and not answering for this long = switched off
const RETRY_UNSUPPORTED_MS = 10 * 60_000;
const MAX_HOSTS = 16;
const MAX_SPEAKERS = 12;
const SERVER_CHECK_MS = 60_000; // how often the music server login is checked while speakers are on

const isHttpUrl = (v: unknown): v is string => {
  if (typeof v !== 'string' || v.length > 300) return false;
  try { return /^https?:$/.test(new URL(v).protocol); } catch { return false; }
};
const trimUrl = (v: string) => v.trim().replace(/\/+$/, '');
const text = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Checks what the settings page sent; `password` empty keeps the saved one. */
export function cleanSettings(raw: Json, saved: SpeakerSettings): { settings?: SpeakerSettings; error?: string } {
  const enabled = raw.enabled === true;
  const url = text(raw.url, 300);
  const user = text(raw.user, 100);
  const password = typeof raw.password === 'string' && raw.password ? raw.password.slice(0, 200) : saved.password;
  const appUrl = text(raw.appUrl, 300);
  const hubUrl = text(raw.hubUrl, 300);
  const hosts = Array.isArray(raw.hosts) ? raw.hosts.map((h) => text(h, 300)).filter(Boolean) : [];
  if (url && !isHttpUrl(url)) return { error: 'bad_url' };
  if (appUrl && !isHttpUrl(appUrl)) return { error: 'bad_app_url' };
  if (hubUrl && !isHttpUrl(hubUrl)) return { error: 'bad_hub_url' };
  if (hosts.length > MAX_HOSTS || hosts.some((h) => !isHttpUrl(h) && !/^[\w.:[\]-]{1,253}$/.test(h))) return { error: 'bad_hosts' };
  if (enabled && !url) return { error: 'bad_url' };
  if (enabled && !user) return { error: 'missing_user' };
  if (enabled && !password) return { error: 'missing_password' };
  return { settings: { enabled, url: url && trimUrl(url), user, password, appUrl: appUrl && trimUrl(appUrl), hubUrl: hubUrl && trimUrl(hubUrl), hosts } };
}

/** The local address this machine uses to reach `host` (no packet is sent). */
function localAddressTo(host: string): Promise<string | null> {
  return new Promise((resolve) => {
    const sock = dgram.createSocket(host.includes(':') ? 'udp6' : 'udp4');
    const done = (v: string | null) => { try { sock.close(); } catch { /* closed */ } resolve(v); };
    sock.on('error', () => done(null));
    sock.connect(9, host, () => {
      try { done(sock.address().address); } catch { done(null); }
    });
  });
}

interface Entry {
  info: RendererInfo;
  player: SpeakerPlayer;
  label: string;
  seen: number;
  hubBase: string;
}

export interface SpeakersOptions {
  hub: ReturnType<typeof createHub>;
  library: ReturnType<typeof createLibrary>;
  streams: Streams;
  dataDir: string;
  port: number;
  /** The device token: the salt of the speakers' server keys. */
  token: () => string;
  /** Multicast search (off in tests, which give the speakers' addresses). */
  multicast?: boolean;
  searchMs?: number;
}

export function createSpeakers({ hub, library, streams, dataDir, port, token, multicast = true, searchMs = SEARCH_MS }: SpeakersOptions) {
  const file = dataDir ? path.join(dataDir, 'speakers.json') : '';
  let settings: SpeakerSettings = { ...EMPTY };
  if (file) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
      const out = cleanSettings({ ...raw, enabled: raw.enabled === true }, { ...EMPTY, password: typeof raw.password === 'string' ? raw.password : '' });
      if (out.settings) settings = out.settings;
    } catch { /* first run */ }
  }

  let subsonic: Subsonic | null = null;
  let discovery: ReturnType<typeof createDiscovery> | null = null;
  let sweepTimer: NodeJS.Timeout | undefined;
  let error: string | null = null;
  const speakers = new Map<string, Entry>(); // by UDN
  const looking = new Set<string>(); // descriptions being fetched
  const unsupported = new Map<string, number>(); // location -> when it turned out not to be a renderer
  const byLocation = new Map<string, string>(); // location -> UDN
  // For the Settings page: how the music server login and the search are doing.
  let server: Omit<SpeakerConnection['server'], 'checkedAgo'> & { checkedAt: number | null } = { state: 'off', checkedAt: null };
  let serverTimer: NodeJS.Timeout | undefined;
  const answered = new Map<string, string>(); // address that answered a search -> its description link
  const failed = new Map<string, 'no_answer' | 'not_speaker'>(); // description link -> why it is no speaker
  const resolved = new Map<string, string>(); // host name entered -> its address

  /** Signs in to the music server (a ping) and remembers how that went. */
  async function checkServer() {
    const s = subsonic;
    if (!s) return;
    try {
      const info = await s.ping();
      if (s === subsonic) server = { state: 'ok', ...info, checkedAt: Date.now() };
    } catch (e) {
      if (s !== subsonic) return;
      const code = e instanceof SubsonicError ? e.code : 'unreachable';
      if (server.state !== 'error' || server.error !== code) console.warn(`[speakers] music server: ${code}`);
      server = { state: 'error', error: code, checkedAt: Date.now() };
    }
  }

  /** Host names entered under Advanced, looked up so an answer from their address is recognized. */
  function resolveHosts() {
    for (const h of settings.hosts) {
      if (/^https?:\/\//i.test(h) || net.isIP(h.replace(/^\[|\]$/g, ''))) continue;
      dns.promises.lookup(h).then((r) => resolved.set(h, r.address), () => resolved.delete(h));
    }
  }

  function save() {
    if (!file) return;
    fs.mkdirSync(dataDir, { recursive: true });
    const tmp = `${file}.tmp`;
    // The music server password lives here: readable by the hub's user only.
    fs.writeFileSync(tmp, JSON.stringify(settings), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }

  const idFor = (udn: string) => `spk-${crypto.createHash('sha1').update(udn).digest('hex').slice(0, 16)}`;

  async function hubBaseFor(info: RendererInfo): Promise<string> {
    if (settings.hubUrl) return settings.hubUrl;
    const host = new URL(info.location).hostname.replace(/^\[|\]$/g, '');
    const local = await localAddressTo(host);
    if (!local) return `http://127.0.0.1:${port}`;
    return `http://${local.includes(':') ? `[${local}]` : local}:${port}`;
  }

  async function add(info: RendererInfo) {
    if (!subsonic || speakers.has(info.udn) || speakers.size >= MAX_SPEAKERS) return;
    const label = speakerLabel(info);
    const name = `${info.name.slice(0, 40 - label.length - 3)} (${label})`;
    const entry: Entry = { info, label, seen: Date.now(), hubBase: await hubBaseFor(info), player: null as unknown as SpeakerPlayer };
    if (!subsonic || speakers.has(info.udn)) return; // switched off or found twice meanwhile
    entry.player = createSpeakerPlayer({
      hub, library, streams, subsonic, renderer: createRenderer(info),
      deviceId: idFor(info.udn), name, serverKeys: subsonic.serverKeys(settings.appUrl, token()),
      hubBase: () => entry.hubBase,
    });
    speakers.set(info.udn, entry);
    byLocation.set(info.location, info.udn);
    if (!entry.player.join()) {
      speakers.delete(info.udn);
      return;
    }
    console.log(`[speakers] found ${name} at ${new URL(info.location).host} (plays from ${entry.hubBase})`);
  }

  async function onFound(f: Found) {
    if (f.from) answered.set(f.from, f.location);
    const known = byLocation.get(f.location);
    if (known && speakers.has(known)) {
      speakers.get(known)!.seen = Date.now();
      return;
    }
    if (looking.has(f.location) || (unsupported.get(f.location) ?? 0) > Date.now() - RETRY_UNSUPPORTED_MS) return;
    looking.add(f.location);
    try {
      const info = await fetchDescription(f.location);
      if (!info) {
        unsupported.set(f.location, Date.now());
        failed.set(f.location, 'not_speaker');
        return;
      }
      failed.delete(f.location);
      const same = speakers.get(info.udn);
      if (same) {
        // The same speaker at a new address (it got a new IP): follow it.
        if (same.info.location !== f.location) await remove(info.udn);
        else return void (same.seen = Date.now());
      }
      await add(info);
    } catch {
      unsupported.set(f.location, Date.now());
      failed.set(f.location, 'no_answer');
    } finally {
      looking.delete(f.location);
    }
  }

  async function remove(udn: string) {
    const e = speakers.get(udn);
    if (!e) return;
    speakers.delete(udn);
    byLocation.delete(e.info.location);
    await e.player.leave();
    console.log(`[speakers] ${e.info.name} is gone`);
  }

  /** Description links entered by hand are looked at directly (they do not need discovery). */
  const lookDirect = () => {
    for (const h of settings.hosts) {
      if (!isHttpUrl(h)) continue;
      const udn = byLocation.get(h);
      unsupported.delete(h);
      if (udn && speakers.has(udn)) {
        void fetchDescription(h).then((i) => { if (i) speakers.get(udn)!.seen = Date.now(); }).catch(() => {});
      } else void onFound({ location: h, usn: h });
    }
  };

  function sweep() {
    const now = Date.now();
    for (const [udn, e] of speakers) if (now - e.seen > GONE_AFTER_MS && e.player.offline) void remove(udn);
    lookDirect();
    resolveHosts();
  }

  function start() {
    if (!settings.enabled || !settings.url || !settings.user || !settings.password) return;
    subsonic = createSubsonic({ url: settings.url, user: settings.user, password: settings.password });
    discovery = createDiscovery({
      onFound: (f) => void onFound(f),
      hosts: () => settings.hosts.filter((h) => !isHttpUrl(h)),
      intervalMs: searchMs,
      multicast,
    });
    lookDirect();
    resolveHosts();
    sweepTimer = setInterval(sweep, searchMs);
    sweepTimer.unref();
    server = { state: 'checking', checkedAt: null };
    void checkServer();
    serverTimer = setInterval(() => void checkServer(), SERVER_CHECK_MS);
    serverTimer.unref();
  }

  async function stop() {
    clearInterval(sweepTimer);
    clearInterval(serverTimer);
    server = { state: 'off', checkedAt: null };
    answered.clear();
    failed.clear();
    resolved.clear();
    discovery?.stop();
    discovery = null;
    subsonic = null;
    await Promise.all([...speakers.keys()].map(remove));
    byLocation.clear();
    unsupported.clear();
    streams.clear();
  }

  /** New settings from the page: checks the music server login first, then restarts with them. */
  async function configure(raw: Json): Promise<{ status: number; body: Json }> {
    const out = cleanSettings(raw, settings);
    if (!out.settings) return { status: 400, body: { error: out.error } };
    const next = out.settings;
    if (next.enabled) {
      try {
        await createSubsonic({ url: next.url, user: next.user, password: next.password }).ping();
      } catch (e) {
        return { status: 400, body: { error: e instanceof SubsonicError ? e.code : 'unreachable' } };
      }
    }
    await stop();
    settings = next;
    error = null;
    try { save(); } catch (e) { error = 'not_saved'; console.error('[speakers] could not save settings:', (e as Error).message); }
    start();
    return { status: 200, body: status() as unknown as Json };
  }

  const ago = (at: number | null | undefined) => (at ? Math.max(0, Math.round((Date.now() - at) / 1000)) : null);

  function connection(): SpeakerConnection {
    const { checkedAt, ...check } = server;
    const firstAt = discovery?.firstAt ?? null;
    const facts = {
      speakers: [...speakers.values()].map((e) => ({ name: e.info.name, location: e.info.location, online: !e.player.offline })),
      answered, failed, resolved,
      searchedFor: firstAt === null ? null : Date.now() - firstAt,
    };
    return {
      server: { ...check, checkedAgo: ago(checkedAt) },
      search: { multicast, everySec: Math.round(searchMs / 1000), lastAgo: ago(discovery?.lastAt) },
      hosts: settings.hosts.map((h) => hostState(h, facts)),
    };
  }

  function status(): SpeakerStatus {
    const { password, ...rest } = settings;
    return {
      ...rest,
      hasPassword: !!password,
      error,
      otherAccount: subsonic ? hub.appsOnOtherAccount(subsonic.serverKeys(settings.appUrl, token())) : [],
      connection: connection(),
      speakers: [...speakers.values()].map((e) => ({
        id: e.player.id, name: e.info.name, label: e.label, model: [e.info.manufacturer, e.info.model].filter(Boolean).join(' '),
        address: new URL(e.info.location).host, playing: e.player.playing, online: !e.player.offline,
      })),
    };
  }

  start();
  /** "Check now": search again and check the music server login (answers once the check is done). */
  async function checkNow() {
    discovery?.search();
    lookDirect();
    resolveHosts();
    await checkServer();
  }

  /**
   * "Test connection": signs in with the address, user name and password as typed, without saving.
   * An empty password means the saved one, but only for the saved address and user: the hub never
   * sends a sign-in made from the saved password to an address it was not saved for.
   */
  async function testLogin(raw: Json): Promise<{ status: number; body: Json }> {
    const url = text(raw.url, 300);
    const user = text(raw.user, 100);
    const sameAccount = trimUrl(url) === settings.url && user === settings.user;
    const typed = typeof raw.password === 'string' ? raw.password.slice(0, 200) : '';
    const out = cleanSettings({ enabled: true, url, user, password: typed }, { ...EMPTY, password: sameAccount ? settings.password : '' });
    if (!out.settings) return { status: 400, body: { error: out.error } };
    const login = out.settings;
    try {
      return { status: 200, body: { ok: true, ...(await createSubsonic(login).ping()) } };
    } catch (e) {
      return { status: 400, body: { error: e instanceof SubsonicError ? e.code : 'unreachable' } };
    }
  }

  /** The device token changed: the apps reconnect with keys salted by the new one, so the speakers follow. */
  function tokenChanged() {
    if (!subsonic) return;
    const keys = subsonic.serverKeys(settings.appUrl, token());
    for (const e of speakers.values()) e.player.setServerKeys(keys);
  }

  return { configure, status, stop, search: checkNow, test: testLogin, tokenChanged };
}
