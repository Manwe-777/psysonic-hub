// A speaker as a player on the hub. It joins like a Psysonic app (through an in-process socket),
// so the apps and the web remote see it, hand playback to it and control it as usual. The hub
// keeps the queue, feeds the speaker one track at a time (and the next one, for gapless playback),
// and saves the shared queue to the music server so a handoff back to an app picks up where it was.
import type { WebSocket } from 'ws';

import type { BrowseRequest, PlayerState, RelayedState, RepeatMode } from '../../shared/protocol.ts';
import type { createHub } from '../core.ts';
import type { createLibrary } from '../library.ts';
import { type AddMode, type Positions, SpeakerQueue } from './queue.ts';
import { ART_PREFIX, STREAM_PREFIX, type Streams } from './streams.ts';
import type { Song, Subsonic } from './subsonic.ts';
import { didl, type Renderer, UpnpError } from './upnp.ts';

type Json = Record<string, unknown>;
type Hub = ReturnType<typeof createHub>;
type Library = ReturnType<typeof createLibrary>;

const POLL_MS = 1000;
const IDLE_POLL_MS = 5000;
const HEARTBEAT_MS = 5000;
const START_GRACE_MS = 6000; // a renderer may report STOPPED while it starts buffering a new track
const END_SLACK_SEC = 4; // "stopped this close to the end" = the track ended
const OFFLINE_AFTER = 8; // failed polls in a row before the speaker counts as gone
const SAVE_DELAY_MS = 1500;
const ADD_TIMEOUT_MS = 15_000;
const COVER_MAX_BYTES = 1024 * 1024;

export interface SpeakerDeps {
  hub: Hub;
  library: Library;
  renderer: Renderer;
  subsonic: Subsonic;
  streams: Streams;
  /** The hub's address as the speaker reaches it, e.g. http://192.168.1.5:5533 */
  hubBase: () => string;
  deviceId: string;
  name: string;
  serverKeys: string[];
}

const ACTIONS_WITH_EDIT = new Set([
  'moveQueue', 'queueAdd', 'removeQueue', 'moveQueueItems', 'clearQueue', 'clearQueueExceptCurrent', 'pruneUpcoming',
  'shuffleQueue', 'shuffleUpcomingQueue', 'undoQueue', 'redoQueue',
]);

/** The stream path of a link the speaker reports when it is one of ours ("" when it plays something else). */
export function streamPathOf(uri: string): string {
  const path = (() => { try { return new URL(uri).pathname; } catch { return ''; } })();
  const i = path.indexOf(STREAM_PREFIX);
  return i >= 0 ? path.slice(i).replace(/\.\w{1,5}$/, '') : '';
}

/** Positions (`i`, `id`) from command arguments; null when malformed. */
function readPositions(args: Json | null): Positions | null {
  const i = args?.i;
  const id = args?.id;
  if (!Array.isArray(i) || !Array.isArray(id) || i.length !== id.length) return null;
  if (!i.every((n) => Number.isInteger(n) && n >= 0) || !id.every((s) => typeof s === 'string')) return null;
  return { i, id };
}

/** Positions from runs `[start, count]` (large selections); null when malformed. */
function fromRuns(raw: unknown, max = 10_000): number[] | null {
  if (!Array.isArray(raw)) return null;
  const out: number[] = [];
  for (const run of raw) {
    if (!Array.isArray(run) || run.length !== 2) return null;
    const [start, count] = run;
    if (!Number.isInteger(start) || !Number.isInteger(count) || start < 0 || count < 1 || out.length + count > max) return null;
    for (let k = 0; k < count; k++) out.push(start + k);
  }
  return out;
}

export function createSpeakerPlayer(d: SpeakerDeps) {
  const { hub, library, renderer, subsonic, streams, deviceId } = d;
  const queue = new SpeakerQueue();
  let playing = false;
  let position = 0;
  let positionAt = Date.now();
  let duration = 0;
  let volume: number | null = null;
  let startedAt = 0; // when the current track was handed to the speaker
  let nextSong: Song | null = null; // what the speaker was told to play next (gapless)
  let currentPath = ''; // the stream path of the current track, as handed to the speaker
  let nextPath = ''; // ...and of the next one
  let lastRel: number | null = null; // the position the speaker reported last time (for the scrobble)
  let gapless = true;
  let failures = 0;
  let scrobbled = false;
  let listened = 0; // seconds of the current track heard (for the scrobble)
  let lastReport = '';
  let lastReportAt = 0;
  let coverFor = '';
  let joined = false;
  let stopped = false;
  let pollTimer: NodeJS.Timeout | undefined;
  let saveTimer: NodeJS.Timeout | undefined;

  // ---- the in-process socket the hub talks to ----
  const socket = {
    readyState: 1,
    send: (raw: string) => {
      let m: Json;
      try { m = JSON.parse(raw); } catch { return; }
      // Never handle a message inside the hub call that sent it: answer on the next turn.
      setImmediate(() => { if (!stopped) onMessage(m); });
    },
    close: () => { /* the hub replaced or dropped us */ },
  } as unknown as WebSocket;

  // ---- work happens one step at a time, in the order it came in ----
  let chain: Promise<unknown> = Promise.resolve();
  const inOrder = (step: () => unknown) => {
    chain = chain.then(step).catch((e) => console.warn(`[speakers] ${d.name}: ${(e as Error).message}`));
    return chain;
  };

  const now = () => position + (playing ? (Date.now() - positionAt) / 1000 : 0);
  const setPosition = (sec: number) => { position = Math.max(0, sec); positionAt = Date.now(); };
  const isActive = () => hub.activeDeviceId() === deviceId;

  // ---- reporting ----
  function report(force = false) {
    if (!joined) return;
    const c = queue.current;
    const state: PlayerState = {
      trackId: c?.id, title: c?.title, artist: c?.artist, album: c?.album, albumId: c?.albumId, artistId: c?.artistId,
      coverArt: c?.coverArt, durationSec: duration || c?.durationSec, positionSec: now(), playing,
      shuffle: queue.shuffle, repeat: queue.repeat, ...(volume === null ? {} : { volume }),
    };
    const key = JSON.stringify({ ...state, positionSec: Math.round((state.positionSec ?? 0) / 3) });
    if (!force && key === lastReport && Date.now() - lastReportAt < HEARTBEAT_MS) return;
    lastReport = key;
    lastReportAt = Date.now();
    hub.reportState(deviceId, state);
    if (playing && c?.coverArt && coverFor !== c.id) void sendCover(c);
  }

  async function sendCover(song: Song) {
    coverFor = song.id;
    const art = await subsonic.coverArt(song.coverArt!, 600, COVER_MAX_BYTES);
    if (art && queue.current?.id === song.id) hub.setCover(deviceId, { trackId: song.id, mime: art.mime, data: art.data });
  }

  const reportQueue = () => { if (joined) hub.reportQueue(deviceId, queue.window()); };

  /** Saves the shared queue soon (several edits in a row are one save) and tells the others it changed. */
  function saveSoon() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => void inOrder(() => save(true)), SAVE_DELAY_MS);
  }

  async function save(signal: boolean): Promise<boolean> {
    clearTimeout(saveTimer);
    try {
      await subsonic.savePlayQueue(queue.ids, queue.current?.id, now() * 1000);
      if (signal && joined) hub.relayToCompatible(deviceId, { t: 'queue-changed', from: deviceId });
      return true;
    } catch (e) {
      console.warn(`[speakers] ${d.name}: could not save the queue: ${(e as Error).message}`);
      return false;
    }
  }

  // ---- talking to the speaker ----
  function links(song: Song) {
    const base = d.hubBase();
    const stream = streams.issue(STREAM_PREFIX, () => subsonic.streamUrl(song.id), song.suffix ? `.${song.suffix.replace(/\W/g, '')}` : '');
    const art = song.coverArt ? streams.issue(ART_PREFIX, () => subsonic.coverUrl(song.coverArt!, 600)) : '';
    const url = `${base}${stream}`;
    return { url, path: stream.replace(/\.\w+$/, ''), meta: didl(song, url, art ? `${base}${art}` : undefined) };
  }

  /** Hands a track to the speaker and starts it (at `at` seconds). */
  async function start(index: number, at = 0, play = true) {
    const song = queue.songs[index];
    if (!song) return;
    queue.index = index;
    const { url, path, meta } = links(song);
    try {
      await renderer.setUri(url, meta);
    } catch (e) {
      // Some renderers refuse a new track while one plays ("transition not available"): stop first.
      if (!(e instanceof UpnpError) || e.code === -1) throw e;
      await renderer.stop().catch(() => {});
      await renderer.setUri(url, meta);
    }
    nextSong = null;
    nextPath = '';
    currentPath = path;
    duration = song.durationSec ?? 0;
    startedAt = Date.now();
    scrobbled = false;
    listened = 0;
    lastRel = null;
    setPosition(at);
    playing = play;
    if (play) {
      await renderer.play();
      if (at > 1) await seekWhenPlaying(at);
      void subsonic.scrobble(song.id, false).catch(() => {});
    }
    report(true);
    reportQueue();
    await prepareNext();
    saveSoon();
  }

  /** Many renderers only take a seek once the track is really playing. */
  async function seekWhenPlaying(at: number) {
    for (let i = 0; i < 20; i++) {
      if ((await renderer.transport().catch(() => '')) === 'PLAYING') break;
      await new Promise((r) => setTimeout(r, 250));
    }
    await renderer.seek(at).catch(() => {});
    setPosition(at);
  }

  /** Tells the speaker what comes next, so it moves on without a gap (when it supports that). */
  async function prepareNext() {
    const n = queue.nextIndex(true);
    const song = n >= 0 ? queue.songs[n] : null;
    if (!gapless || !song || song === nextSong) return;
    try {
      const { url, path, meta } = links(song);
      await renderer.setNextUri(url, meta);
      nextSong = song;
      nextPath = path;
    } catch {
      gapless = false; // not supported: the hub starts the next track itself when one ends
      nextSong = null;
      nextPath = '';
    }
  }

  /** The queue changed around the playing track: the prepared next track may be wrong now. */
  async function queueEdited() {
    nextSong = null;
    nextPath = '';
    reportQueue();
    report(true);
    await prepareNext();
    saveSoon();
  }

  // ---- watching the speaker ----
  async function poll() {
    let transport: string;
    let pos: Awaited<ReturnType<Renderer['position']>>;
    try {
      [transport, pos] = await Promise.all([renderer.transport(), renderer.position()]);
      failures = 0;
    } catch {
      if (++failures === OFFLINE_AFTER && playing) {
        playing = false; // the speaker is gone (switched off, network): stop counting time
        report(true);
      }
      return;
    }
    const reported = streamPathOf(pos.trackUri);
    const settled = Date.now() - startedAt > START_GRACE_MS;
    if (reported && nextPath && reported === nextPath) {
      await movedOn(); // the speaker went on to the next track by itself (gapless)
    } else if (pos.trackUri && reported !== currentPath && settled && (playing || transport === 'PLAYING')) {
      // The speaker plays something that is not our current track (its own app, a radio...).
      playing = false;
      report(true);
      return;
    }
    if (pos.durationSec) duration = pos.durationSec;
    if (transport === 'PLAYING') {
      // Heard = how far the track moved between polls; a jump (a seek) does not count.
      const step = pos.relSec !== null && lastRel !== null ? pos.relSec - lastRel : 0;
      if (playing && step > 0 && step <= 15) listened += step;
      lastRel = pos.relSec;
      if (pos.relSec !== null) setPosition(pos.relSec);
      playing = true;
      maybeScrobble();
    } else if (transport === 'PAUSED_PLAYBACK') {
      if (pos.relSec !== null) setPosition(pos.relSec);
      playing = false;
    } else if ((transport === 'STOPPED' || transport === 'NO_MEDIA_PRESENT') && playing && Date.now() - startedAt > START_GRACE_MS) {
      await ended();
    }
    if (transport !== 'PLAYING') lastRel = null;
    report();
  }

  /** The speaker went on to the track it was told about (gapless). */
  async function movedOn() {
    const n = queue.nextIndex(true);
    if (n >= 0) queue.index = n;
    currentPath = nextPath;
    nextSong = null;
    nextPath = '';
    startedAt = Date.now();
    scrobbled = false;
    listened = 0;
    lastRel = null;
    duration = queue.current?.durationSec ?? 0;
    setPosition(0);
    if (queue.current) void subsonic.scrobble(queue.current.id, false).catch(() => {});
    reportQueue();
    report(true);
    await prepareNext();
    saveSoon();
  }

  /** The speaker stopped: the end of the track (play the next one) or someone pressed stop. */
  async function ended() {
    const atEnd = !duration || now() >= duration - END_SLACK_SEC;
    const n = atEnd ? queue.nextIndex(true) : -1;
    if (n >= 0) return start(n, 0, true);
    playing = false;
    if (atEnd) setPosition(0); // the queue ran out: rest at the start of the last track
    report(true);
    saveSoon();
  }

  function maybeScrobble() {
    const c = queue.current;
    if (scrobbled || !c) return;
    const len = duration || c.durationSec || 0;
    if (listened >= 240 || (len > 30 && listened >= len / 2)) {
      scrobbled = true;
      void subsonic.scrobble(c.id, true).catch(() => {});
    }
  }

  /** While idle, only check that the speaker still answers (so a switched-off one can be dropped). */
  async function probe() {
    try {
      await renderer.transport();
      failures = 0;
    } catch {
      failures++;
    }
  }

  function schedule() {
    clearTimeout(pollTimer);
    if (stopped) return;
    const busy = playing || isActive();
    pollTimer = setTimeout(() => {
      // Polls go through the same line as commands, so a poll never sees half of a track change.
      void inOrder(() => (playing || isActive() ? poll() : probe())).finally(schedule);
    }, busy ? POLL_MS : IDLE_POLL_MS);
  }

  // ---- what the hub sends ----
  function onMessage(m: Json) {
    switch (m.t) {
      case 'command':
        return void inOrder(() => command(String(m.action), (m.args ?? null) as Json | null));
      case 'yield':
        return void inOrder(() => yieldTo());
      case 'takeover':
        return void inOrder(() => takeover((m.state ?? null) as RelayedState | null, Number(m.ageMs) || 0, m.fresh === true));
      case 'browse':
        return void browse(m.rid, m.req as BrowseRequest);
      case 'art-request':
        return void art(m.rid, m.coverArt, Number(m.size) || 300);
    }
  }

  async function browse(rid: unknown, req: BrowseRequest) {
    try {
      library.browseResult(deviceId, rid, await subsonic.browse(req), undefined);
    } catch (e) {
      library.browseResult(deviceId, rid, null, (e as { code?: string }).code ?? 'lookup_failed');
    }
  }

  async function art(rid: unknown, coverArt: unknown, size: number) {
    const a = typeof coverArt === 'string' ? await subsonic.coverArt(coverArt, size) : null;
    library.artReceived(deviceId, { rid, ...(a ?? {}) });
  }

  /** Another device takes over: pause, save the queue and position, then say so. */
  async function yieldTo() {
    clearTimeout(saveTimer);
    if (playing) {
      await renderer.pause().catch(() => renderer.stop().catch(() => {}));
      setPosition(now());
      playing = false;
    }
    const ok = await save(false);
    report(true);
    hub.yielded(deviceId, ok, ok ? undefined : 'queue_save_failed');
  }

  /** Playback moves here: load the shared queue from the music server and continue where it was. */
  async function takeover(state: RelayedState | null, ageMs: number, fresh: boolean) {
    try {
      const pq = await subsonic.getPlayQueue();
      if (!pq.songs.length) return hub.takeoverFailed(deviceId, 'queue_unavailable');
      if (state?.shuffle !== undefined) queue.shuffle = state.shuffle;
      if (state?.repeat) queue.repeat = state.repeat;
      const handed = !fresh && state?.trackId && pq.songs.some((s) => s.id === state.trackId) ? state.trackId : pq.current;
      queue.load(pq.songs, handed);
      // The hub knows where the previous device stopped; the server only has its last save.
      const at = !fresh && state?.trackId && state.trackId === queue.current?.id && typeof state.positionSec === 'number'
        ? state.positionSec + (state.playing ? Math.max(0, ageMs) / 1000 : 0)
        : (pq.current === queue.current?.id ? (pq.positionMs ?? 0) / 1000 : 0);
      const len = queue.current?.durationSec ?? 0;
      await start(queue.index, len ? Math.min(at, Math.max(0, len - 2)) : at, true);
      schedule();
    } catch (e) {
      console.warn(`[speakers] ${d.name}: takeover failed: ${(e as Error).message}`);
      playing = false;
      hub.takeoverFailed(deviceId, 'speaker_unavailable');
    }
  }

  // ---- commands from remotes ----
  const pendingAdds = new Map<string, { mode: AddMode; at: number; parts: (string[] | undefined)[]; timer: NodeJS.Timeout }>();

  /** Puts the parts of a long "add these tracks" together; returns the whole add once its last part is in. */
  function collectAdd(args: Json | null): { mode: AddMode; at: number; ids: string[] } | null {
    const { batch, part, parts, mode, ids } = args ?? {};
    if (typeof batch !== 'string' || !batch || batch.length > 40) return null;
    if (!Number.isInteger(parts) || (parts as number) < 1 || (parts as number) > 200) return null;
    if (!Number.isInteger(part) || (part as number) < 0 || (part as number) >= (parts as number)) return null;
    if (mode !== 'end' && mode !== 'next' && mode !== 'at') return null;
    if (!Array.isArray(ids) || !ids.every((s) => typeof s === 'string')) return null;
    const at = Number.isInteger(args?.at) && (args!.at as number) >= 0 ? (args!.at as number) : 0;
    let entry = pendingAdds.get(batch);
    if (!entry) {
      entry = { mode, at, parts: new Array(parts as number).fill(undefined), timer: setTimeout(() => pendingAdds.delete(batch), ADD_TIMEOUT_MS) };
      pendingAdds.set(batch, entry);
    }
    if (entry.parts.length !== parts) return null;
    entry.parts[part as number] = ids as string[];
    if (entry.parts.some((p) => p === undefined)) return null;
    clearTimeout(entry.timer);
    pendingAdds.delete(batch);
    return { mode: entry.mode, at: entry.at, ids: entry.parts.flat() as string[] };
  }

  /** Looks tracks up by id, a few at a time; unknown ids are skipped. */
  async function songsFor(ids: string[]): Promise<Song[]> {
    const out: (Song | null)[] = new Array(ids.length).fill(null);
    let next = 0;
    const worker = async () => {
      while (next < ids.length) {
        const i = next++;
        out[i] = await subsonic.getSong(ids[i]).catch(() => null);
      }
    };
    await Promise.all(Array.from({ length: Math.min(6, ids.length) }, worker));
    return out.filter((s): s is Song => !!s);
  }

  async function resume() {
    if (!queue.current) return;
    const t = await renderer.transport().catch(() => 'STOPPED');
    if (t === 'PAUSED_PLAYBACK') {
      await renderer.play();
      playing = true;
      startedAt = Date.now();
      setPosition(position);
      report(true);
      schedule();
      return;
    }
    if (t !== 'PLAYING') await start(queue.index, position, true);
    else playing = true;
    schedule();
  }

  async function pause() {
    if (!playing) return;
    await renderer.pause();
    setPosition(now());
    playing = false;
    report(true);
    saveSoon();
  }

  async function playItem(args: Json | null) {
    const songs = await subsonic.playable(args?.kind, args?.id);
    if (!songs.length) return;
    if (args?.mode === 'next' || args?.mode === 'add') {
      queue.add(songs, args.mode === 'next' ? 'next' : 'end');
      return queueEdited();
    }
    const at = typeof args?.index === 'number' && args.index >= 0 && args.index < songs.length ? args.index : 0;
    queue.load(songs, undefined, at);
    await start(queue.index, 0, true);
    schedule();
  }

  async function edit(action: string, args: Json | null) {
    switch (action) {
      case 'moveQueue': queue.move(args?.from, args?.to, args?.trackId); break;
      case 'queueAdd': {
        const add = collectAdd(args);
        if (!add) return; // more parts to come
        queue.add(await songsFor(add.ids), add.mode, add.at);
        break;
      }
      case 'removeQueue': {
        const p = readPositions(args);
        if (p) queue.remove(p);
        break;
      }
      case 'moveQueueItems': {
        const p = readPositions(args);
        const indices = p ? p.i : fromRuns(args?.r);
        const gap = args?.gap;
        if (!indices || !Number.isInteger(gap)) break;
        if (p && !p.i.every((i, k) => queue.songs[i]?.id === p.id[k])) break; // the queue changed meanwhile
        queue.moveBlock(indices, gap as number);
        break;
      }
      case 'clearQueue':
        queue.clear();
        if (playing) await renderer.stop().catch(() => {});
        playing = false;
        setPosition(0);
        break;
      case 'clearQueueExceptCurrent': queue.clearExceptCurrent(); break;
      case 'pruneUpcoming': queue.pruneUpcoming(); break;
      case 'shuffleQueue': queue.shuffleAll(); break;
      case 'shuffleUpcomingQueue': queue.shuffleUpcoming(); break;
      // undo/redo are kept by the apps; the speaker only signals so the remote shows the real queue
    }
    await queueEdited();
  }

  async function command(action: string, args: Json | null) {
    if (ACTIONS_WITH_EDIT.has(action)) return edit(action, args);
    switch (action) {
      case 'play': return resume();
      case 'pause': return pause();
      case 'toggle': return playing ? pause() : resume();
      case 'next': {
        const n = queue.nextIndex(false);
        if (n >= 0) await start(n, 0, true);
        return schedule();
      }
      case 'prev': {
        if (now() > 3) {
          await renderer.seek(0).catch(() => {});
          setPosition(0);
          return report(true);
        }
        const p = queue.prevIndex();
        if (p >= 0) await start(p, 0, true);
        return schedule();
      }
      case 'seek': {
        const sec = Number(args?.positionSec);
        if (!Number.isFinite(sec)) return;
        await renderer.seek(Math.max(0, duration ? Math.min(sec, duration - 1) : sec));
        setPosition(sec);
        return report(true);
      }
      case 'volume': {
        const v = Number(args?.volume);
        if (!Number.isFinite(v)) return;
        await renderer.setVolume(v);
        volume = Math.min(1, Math.max(0, v));
        return report(true);
      }
      case 'shuffle':
        queue.setShuffle(args?.value === true);
        return queueEdited();
      case 'repeat': {
        const r = args?.value;
        if (r === 'off' || r === 'all' || r === 'one') queue.repeat = r as RepeatMode;
        nextSong = null;
        report(true);
        return prepareNext();
      }
      case 'playIndex': {
        const i = queue.resolve(args?.index, args?.trackId);
        if (i >= 0) await start(i, 0, true);
        return schedule();
      }
      case 'playItem':
        return playItem(args);
    }
  }

  // ---- life cycle ----
  /** New keys (the device token changed): the hub compares the speaker with the apps by them. */
  function setServerKeys(keys: string[]) {
    d.serverKeys = keys;
    if (joined) hub.setServer(deviceId, keys);
  }

  function join(): boolean {
    const out = hub.join(deviceId, { ws: socket, name: d.name, kind: 'speaker', server: d.serverKeys });
    if (out.error) {
      console.warn(`[speakers] ${d.name} cannot join the hub: ${out.error}`);
      return false;
    }
    joined = true;
    void renderer.volume().then((v) => { volume = v; }).catch(() => {});
    schedule();
    return true;
  }

  /** Leaves the hub (the speaker went away, or speakers were switched off). */
  async function leave() {
    if (stopped) return;
    stopped = true;
    clearTimeout(pollTimer);
    clearTimeout(saveTimer);
    for (const a of pendingAdds.values()) clearTimeout(a.timer);
    if (joined && queue.songs.length && isActive()) await save(false);
    joined = false;
    if (hub.leave(deviceId, socket)) library.deviceLeft(deviceId);
  }

  return {
    id: deviceId, join, leave, setServerKeys, queue,
    get playing() { return playing; },
    get offline() { return failures >= OFFLINE_AFTER; },
    /** For tests: wait until everything queued so far is done. */
    settle: () => chain,
    poll: () => inOrder(poll),
  };
}

export type SpeakerPlayer = ReturnType<typeof createSpeakerPlayer>;
