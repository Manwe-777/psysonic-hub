// A small Subsonic (Navidrome) client for the speakers the hub plays on.
// Only what a speaker needs: the shared play queue, library lookups for remotes, artwork,
// stream links and scrobbles. The password stays here: requests use the salted token form.
import crypto from 'node:crypto';

import type { AlbumSort, BrowseRequest, BrowseResult, LibraryItem } from '../../shared/protocol.ts';
import { dropUndefined } from '../core.ts';

type Json = Record<string, unknown>;

export interface SubsonicCredentials {
  url: string;
  user: string;
  password: string;
}

/** A song, reduced to what the hub shows and plays. */
export interface Song {
  id: string;
  title?: string;
  artist?: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  coverArt?: string;
  durationSec?: number;
  track?: number;
  disc?: number;
  year?: number;
  contentType?: string;
  suffix?: string;
}

export interface PlayQueue {
  songs: Song[];
  current?: string;
  positionMs?: number;
}

export class SubsonicError extends Error {
  code: string;

  constructor(code: string, message = code) {
    super(message);
    this.code = code;
  }
}

const CLIENT = 'psysonic-hub';
const API_VERSION = '1.16.1';
const TIMEOUT_MS = 10_000;
export const ALBUM_PAGE = 40;
export const ARTIST_PAGE = 200;
const ART_MAX_BYTES = 256 * 1024;
const URL_MAX = 6000; // longer requests (big queues) go as a form POST

/** The music server address as Psysonic normalizes it before hashing. */
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw.trim());
    return `${u.protocol}//${u.host.toLowerCase()}${u.pathname.replace(/\/+$/, '')}`;
  } catch {
    return raw.trim().toLowerCase().replace(/\/+$/, '');
  }
}

const KEY_SALT_PREFIX = 'psysonic-hub-server-key:';
const KEY_ITERATIONS = 100_000;
const KEY_CACHE_LIMIT = 64;
/** The slow hash runs once per token + address + user; later calls take the cached key. */
const keyCache = new Map<string, string>();

/**
 * The "music server + account" key the Psysonic apps send, so handoffs only match the same account:
 * PBKDF2-HMAC-SHA256 salted with the hub's device token (docs/PROTOCOL.md, "Server keys").
 */
export function serverKey(url: string, user: string, token: string): string {
  const secret = `${normalizeUrl(url)}\n${user.trim().toLowerCase()}`;
  const salt = `${KEY_SALT_PREFIX}${token.trim()}`;
  const id = `${salt}\u0000${secret}`;
  let key = keyCache.get(id);
  if (!key) {
    if (keyCache.size >= KEY_CACHE_LIMIT) keyCache.clear();
    key = crypto.pbkdf2Sync(secret, salt, KEY_ITERATIONS, 32, 'sha256').toString('hex');
    keyCache.set(id, key);
  }
  return key;
}

/**
 * The ways an address can be entered in a Psysonic app: the apps keep it as typed (adding http://
 * only when they connect), so `music.example.com`, `http://...` and `https://...` hash differently.
 */
export function addressForms(raw: string): string[] {
  const typed = raw.trim();
  let u: URL;
  try {
    u = new URL(/^https?:\/\//i.test(typed) ? typed : `http://${typed}`);
  } catch {
    return [typed];
  }
  const bare = `${u.host}${u.pathname.replace(/\/+$/, '')}`;
  return [...new Set([typed, `https://${bare}`, `http://${bare}`, bare])];
}

const str = (v: unknown) => (typeof v === 'string' && v ? v : undefined);
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : undefined);
const list = (v: unknown): Json[] => (Array.isArray(v) ? v : v && typeof v === 'object' ? [v as Json] : []);

export const toSong = (s: Json): Song => dropUndefined({
  id: String(s.id), title: str(s.title), artist: str(s.artist), artistId: str(s.artistId), album: str(s.album),
  albumId: str(s.albumId), coverArt: str(s.coverArt), durationSec: num(s.duration), track: num(s.track),
  disc: num(s.discNumber), year: num(s.year), contentType: str(s.contentType), suffix: str(s.suffix),
});
const albumItem = (a: Json): LibraryItem => dropUndefined({
  id: String(a.id), name: str(a.name) ?? str(a.title), artist: str(a.artist), artistId: str(a.artistId),
  coverArt: str(a.coverArt), year: num(a.year), songCount: num(a.songCount),
});
const artistItem = (a: Json): LibraryItem => dropUndefined({
  id: String(a.id), name: str(a.name), coverArt: str(a.coverArt), albumCount: num(a.albumCount),
});
const playlistItem = (p: Json): LibraryItem => dropUndefined({
  id: String(p.id), name: str(p.name), coverArt: str(p.coverArt), songCount: num(p.songCount), durationSec: num(p.duration),
});
const songItem = (s: Json): LibraryItem => {
  const { contentType: _c, suffix: _s, ...item } = toSong(s);
  return item;
};
const withId = (v: unknown): v is Json => !!v && typeof v === 'object' && (v as Json).id !== undefined;

export function createSubsonic(creds: SubsonicCredentials) {
  const base = creds.url.trim().replace(/\/+$/, '');

  /** Fresh salted token parameters for one request (the password itself never leaves the hub). */
  const authParams = () => {
    const salt = crypto.randomBytes(8).toString('hex');
    const token = crypto.createHash('md5').update(creds.password + salt).digest('hex');
    return { u: creds.user, t: token, s: salt, v: API_VERSION, c: CLIENT };
  };

  const query = (params: Record<string, unknown>) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...authParams(), ...params })) {
      if (v === undefined || v === null) continue;
      for (const one of Array.isArray(v) ? v : [v]) q.append(k, String(one));
    }
    return q;
  };

  /** A link with its own auth, for things fetched by someone else (the speaker streams from it). */
  const link = (method: string, params: Record<string, unknown>) => `${base}/rest/${method}?${query(params)}`;

  async function call(method: string, params: Record<string, unknown> = {}): Promise<Json> {
    const q = query({ ...params, f: 'json' });
    const url = `${base}/rest/${method}`;
    const long = url.length + q.toString().length > URL_MAX;
    let resp: Response;
    try {
      resp = await fetch(long ? url : `${url}?${q}`, {
        method: long ? 'POST' : 'GET',
        headers: long ? { 'content-type': 'application/x-www-form-urlencoded' } : undefined,
        body: long ? q.toString() : undefined,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      throw new SubsonicError('unreachable', (e as Error).message);
    }
    if (!resp.ok) throw new SubsonicError(resp.status === 401 ? 'unauthorized' : 'http_error', `HTTP ${resp.status}`);
    let body: Json;
    try { body = (await resp.json()) as Json; } catch { throw new SubsonicError('not_subsonic'); }
    const r = body['subsonic-response'] as Json | undefined;
    if (!r) throw new SubsonicError('not_subsonic');
    if (r.status !== 'ok') {
      const err = (r.error ?? {}) as Json;
      // 40/41: wrong user name or password, 50: not allowed, 70: not found
      const code = err.code === 40 || err.code === 41 ? 'unauthorized' : err.code === 70 ? 'not_found' : 'server_error';
      throw new SubsonicError(code, typeof err.message === 'string' ? err.message : code);
    }
    return r;
  }

  /** Checks the login; answers which server it is (OpenSubsonic servers say their name and version). */
  const ping = async (): Promise<{ name?: string; version?: string }> => {
    const r = await call('ping');
    return dropUndefined({ name: str(r.type), version: str(r.serverVersion) });
  };

  async function getPlayQueue(): Promise<PlayQueue> {
    try {
      const pq = ((await call('getPlayQueue')).playQueue ?? {}) as Json;
      return {
        songs: list(pq.entry).filter(withId).map(toSong),
        current: pq.current !== undefined ? String(pq.current) : undefined,
        positionMs: num(pq.position),
      };
    } catch (e) {
      if ((e as SubsonicError).code === 'not_found') return { songs: [] }; // no saved queue yet
      throw e;
    }
  }

  /** Saves the shared queue (Subsonic positions are milliseconds). */
  const savePlayQueue = async (ids: string[], current: string | undefined, positionMs: number) => {
    await call('savePlayQueue', ids.length ? { id: ids, current, position: Math.max(0, Math.round(positionMs)) } : {});
  };

  const getSong = async (id: string): Promise<Song | null> => {
    const s = (await call('getSong', { id })).song;
    return withId(s) ? toSong(s) : null;
  };

  async function getAlbum(id: string) {
    const a = ((await call('getAlbum', { id })).album ?? {}) as Json;
    return { album: a, songs: list(a.song).filter(withId) };
  }

  async function getPlaylist(id: string) {
    const p = ((await call('getPlaylist', { id })).playlist ?? {}) as Json;
    return { playlist: p, songs: list(p.entry).filter(withId) };
  }

  /** The songs "play this album / playlist / song" refers to. */
  async function playable(kind: unknown, id: unknown): Promise<Song[]> {
    if (typeof id !== 'string' || !id) return [];
    if (kind === 'album') return (await getAlbum(id)).songs.map(toSong);
    if (kind === 'playlist') return (await getPlaylist(id)).songs.map(toSong);
    if (kind === 'song') {
      const s = await getSong(id);
      return s ? [s] : [];
    }
    return [];
  }

  /** Answers a remote's library lookup the same way the Psysonic apps do. */
  async function browse(req: BrowseRequest): Promise<BrowseResult> {
    switch (req.kind) {
      case 'albums': {
        const type: AlbumSort = req.sort;
        const albums = list(((await call('getAlbumList2', { type, size: ALBUM_PAGE, offset: req.offset })).albumList2 as Json)?.album);
        return { albums: albums.filter(withId).map(albumItem), more: albums.length === ALBUM_PAGE };
      }
      case 'artists': {
        const index = list(((await call('getArtists')).artists as Json)?.index);
        const all = index.flatMap((i) => list(i.artist)).filter(withId);
        return {
          artists: all.slice(req.offset, req.offset + ARTIST_PAGE).map(artistItem),
          more: all.length > req.offset + ARTIST_PAGE,
        };
      }
      case 'search': {
        const r = ((await call('search3', { query: req.query, albumCount: 20, artistCount: 10, songCount: 40 })).searchResult3 ?? {}) as Json;
        return {
          artists: list(r.artist).filter(withId).map(artistItem),
          albums: list(r.album).filter(withId).map(albumItem),
          songs: list(r.song).filter(withId).map(songItem),
        };
      }
      case 'album': {
        const { album, songs } = await getAlbum(req.id);
        return { item: albumItem(album), songs: songs.map(songItem) };
      }
      case 'artist': {
        const a = ((await call('getArtist', { id: req.id })).artist ?? {}) as Json;
        return { item: artistItem(a), albums: list(a.album).filter(withId).map(albumItem) };
      }
      case 'playlists':
        return { playlists: list(((await call('getPlaylists')).playlists as Json)?.playlist).filter(withId).map(playlistItem) };
      case 'playlist': {
        const { playlist, songs } = await getPlaylist(req.id);
        return { item: playlistItem(playlist), songs: songs.map(songItem) };
      }
    }
  }

  /** Artwork as base64, or null when there is none (or it is too large for the hub). */
  async function coverArt(id: string, size: number, maxBytes = ART_MAX_BYTES): Promise<{ mime: string; data: string } | null> {
    try {
      const resp = await fetch(link('getCoverArt', { id, size }), { signal: AbortSignal.timeout(TIMEOUT_MS) });
      const mime = (resp.headers.get('content-type') || '').split(';')[0].trim();
      if (!resp.ok || !/^image\/(jpeg|png|webp)$/.test(mime)) return null;
      const buf = Buffer.from(await resp.arrayBuffer());
      return buf.length > maxBytes ? null : { mime, data: buf.toString('base64') };
    } catch {
      return null;
    }
  }

  const scrobble = async (id: string, submission: boolean) => {
    await call('scrobble', { id, submission, time: submission ? Date.now() : undefined });
  };

  return {
    ping, getPlayQueue, savePlayQueue, getSong, playable, browse, coverArt, scrobble,
    /** The server's own stream link (with auth): only the hub fetches it, speakers get a ticket instead. */
    streamUrl: (id: string) => link('stream', { id, format: 'raw' }),
    coverUrl: (id: string, size: number) => link('getCoverArt', { id, size }),
    /**
     * Hashes for the hub's server address and the address the apps use, like an app's main and
     * alternate, each in every form an app may have it typed in.
     */
    serverKeys: (appUrl: string, token: string) =>
      [...new Set([creds.url, appUrl].filter(Boolean).flatMap(addressForms).map((u) => serverKey(u, creds.user, token)))],
  };
}

export type Subsonic = ReturnType<typeof createSubsonic>;
