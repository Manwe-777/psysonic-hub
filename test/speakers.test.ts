// Network speakers: the queue rules, the UPnP pieces, and the whole thing end to end with a pretend
// speaker and a pretend music server (tools/fakespeaker.ts, tools/fakesubsonic.ts).
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import WebSocket from 'ws';

import { hostState, NO_ANSWER_AFTER_MS } from '../server/speakers/hosts.ts';
import { cleanSettings } from '../server/speakers/index.ts';
import { streamPathOf } from '../server/speakers/player.ts';
import { SpeakerQueue } from '../server/speakers/queue.ts';
import { foundFrom } from '../server/speakers/ssdp.ts';
import { addressForms, createSubsonic, normalizeUrl, serverKey } from '../server/speakers/subsonic.ts';
import { didl, formatTime, parseDescription, parseTime, speakerLabel } from '../server/speakers/upnp.ts';
import { createFakeSpeaker } from '../tools/fakespeaker.ts';
import { createFakeSubsonic } from '../tools/fakesubsonic.ts';
import type { TestProc, TestSocket } from './types.ts';

const song = (id: string) => ({ id, title: id, durationSec: 100 });
const ids = (q: SpeakerQueue) => q.songs.map((s) => s.id);

// ---- the queue ----
{
  const q = new SpeakerQueue(() => 0.999); // "random" that keeps the order: every swap is with itself
  q.load(['a', 'b', 'c', 'd'].map(song), 'b');
  assert.equal(q.index, 1, 'loading lands on the saved current track');
  assert.equal(q.nextIndex(true), 2);
  q.index = 3;
  assert.equal(q.nextIndex(true), -1, 'the end of the queue without repeat stops');
  q.repeat = 'all';
  assert.equal(q.nextIndex(true), 0, 'repeat all wraps around');
  q.repeat = 'one';
  assert.equal(q.nextIndex(true), 3, 'repeat one plays the same track again when it ends by itself');
  q.index = 1;
  assert.equal(q.nextIndex(false), 2, 'but a skip with repeat one still moves on');
  q.repeat = 'off';
  q.index = 0;
  assert.equal(q.prevIndex(), 0, 'previous on the first track stays there');

  q.load(['a', 'b', 'c', 'd'].map(song), 'b');
  assert.equal(q.move(3, 0, 'd'), true);
  assert.deepEqual(ids(q), ['d', 'a', 'b', 'c']);
  assert.equal(q.current!.id, 'b', 'moving another track keeps the playing one playing');
  assert.equal(q.move(0, 2, 'x'), false, 'a move is refused when the position no longer holds the track the remote saw');

  q.load(['a', 'b', 'c', 'd', 'e'].map(song), 'c');
  q.moveBlock([0, 1], 4);
  assert.deepEqual(ids(q), ['c', 'd', 'a', 'b', 'e'], 'a block lands before the gap, counted in the queue as it was');
  assert.equal(q.current!.id, 'c');

  q.load(['a', 'b', 'a', 'c'].map(song), 'b');
  q.remove({ i: [2, 1], id: ['a', 'b'] });
  assert.deepEqual(ids(q), ['a', 'b', 'c'], 'removing never takes out the playing track, and takes the exact entry the remote saw');

  q.load(['a', 'b'].map(song), 'a');
  q.add([song('x'), song('y')], 'next');
  assert.deepEqual(ids(q), ['a', 'x', 'y', 'b'], '"play next" goes right after the current track');
  q.add([song('z')], 'end');
  q.add([song('w')], 'at', 1);
  assert.deepEqual(ids(q), ['a', 'w', 'x', 'y', 'b', 'z']);

  const s = new SpeakerQueue(() => 0); // always swaps with the first candidate: a visible reorder
  s.load(['a', 'b', 'c', 'd'].map(song), 'a');
  s.setShuffle(true);
  assert.equal(s.current!.id, 'a', 'shuffle keeps the playing track');
  assert.notDeepEqual(ids(s), ['a', 'b', 'c', 'd'], 'shuffle reorders the tracks after it');
  s.add([song('e')], 'end');
  s.setShuffle(false);
  assert.deepEqual(ids(s), ['a', 'b', 'c', 'd', 'e'], 'switching shuffle off puts the order back, with tracks added meanwhile in place');

  const w = new SpeakerQueue();
  w.load(Array.from({ length: 1000 }, (_, i) => song(`t${i}`)), 't500');
  const win = w.window();
  assert.equal(win.total, 1000);
  assert.equal(win.offset, 480, 'remotes see a few tracks before the current one');
  assert.equal(win.tracks.length, 300);
  assert.equal(win.tracks[win.index - win.offset].id, 't500');
  w.clear();
  assert.equal(w.window().index, -1, 'an empty queue has no current track');
}

// ---- UPnP pieces ----
{
  assert.equal(formatTime(3725.9), '1:02:05');
  assert.equal(parseTime('0:03:21.500'), 201.5);
  assert.equal(parseTime('NOT_IMPLEMENTED'), null);

  const desc = (control: string) => `<root><URLBase>http://10.0.0.5:49152/</URLBase><device><friendlyName>Kitchen &amp; Co</friendlyName>
    <manufacturer>Linkplay</manufacturer><modelName>WiiM Mini</modelName><UDN>uuid:abc</UDN><serviceList>
    <service><serviceType>urn:schemas-upnp-org:service:AVTransport:1</serviceType><controlURL>${control}</controlURL></service>
    </serviceList></device></root>`;
  const info = parseDescription(desc('/upnp/control/rendertransport1'), 'http://10.0.0.5:49152/description.xml')!;
  assert.equal(info.name, 'Kitchen & Co');
  assert.equal(info.avTransport.controlUrl, 'http://10.0.0.5:49152/upnp/control/rendertransport1');
  assert.equal(info.renderingControl, null, 'a speaker without volume control is still a speaker');
  assert.equal(speakerLabel(info), 'WiiM');
  assert.equal(speakerLabel({ manufacturer: 'Samsung', model: 'TV', name: 'Living room' }), 'DLNA');
  assert.equal(parseDescription(desc('http://10.0.0.9/evil'), 'http://10.0.0.5:49152/description.xml'), null,
    'control requests never go to another address than the device that described itself');
  assert.equal(parseDescription('<root><device><UDN>uuid:x</UDN></device></root>', 'http://10.0.0.5/'), null, 'no AVTransport = not a renderer');

  const meta = didl({ id: 'a"1', title: 'Rock & <Roll>', artist: 'X', durationSec: 61, contentType: 'audio/flac' }, 'http://h/s?a=1&b=2');
  assert.match(meta, /Rock &amp; &lt;Roll&gt;/, 'titles are escaped in the metadata');
  assert.match(meta, /protocolInfo="http-get:\*:audio\/flac:\*" duration="0:01:01.000">http:\/\/h\/s\?a=1&amp;b=2</);

  const reply = 'HTTP/1.1 200 OK\r\nLOCATION: http://10.0.0.5:49152/description.xml\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: uuid:abc::x\r\n\r\n';
  assert.deepEqual(foundFrom(reply), { location: 'http://10.0.0.5:49152/description.xml', usn: 'uuid:abc::x' });
  assert.equal(foundFrom(reply.replace('MediaRenderer', 'MediaServer')), null, 'media servers are not speakers');
  assert.equal(foundFrom('NOTIFY * HTTP/1.1\r\nNT: urn:schemas-upnp-org:device:MediaRenderer:1\r\nNTS: ssdp:byebye\r\nLOCATION: http://x/\r\n\r\n'), null);
  assert.equal(foundFrom(reply.replace('http://10.0.0.5:49152', 'file://')), null, 'only http(s) descriptions are fetched');

  assert.equal(streamPathOf('http://192.168.1.2:5533/speakers/stream/abc_DEF-123456789012345678.flac'), '/speakers/stream/abc_DEF-123456789012345678');
  assert.equal(streamPathOf('http://radio.example/live.mp3'), '');
}

// ---- settings and server keys ----
{
  const saved = { enabled: true, url: 'http://n:4533', user: 'me', password: 'secret', appUrl: '', hubUrl: '', hosts: [] };
  assert.equal(cleanSettings({ enabled: true, url: 'http://n:4533/', user: 'me' }, saved).settings!.password, 'secret', 'an empty password keeps the saved one');
  assert.equal(cleanSettings({ enabled: true, url: 'http://n:4533/', user: 'me' }, saved).settings!.url, 'http://n:4533');
  assert.equal(cleanSettings({ enabled: true, url: 'ftp://n', user: 'me' }, saved).error, 'bad_url');
  assert.equal(cleanSettings({ enabled: true, url: 'http://n', user: '' }, saved).error, 'missing_user');
  assert.equal(cleanSettings({ enabled: false, hosts: ['10.0.0.5', 'http://x/d.xml', 'bad host!'] }, saved).error, 'bad_hosts');
  assert.equal(cleanSettings({ enabled: false }, saved).settings!.enabled, false, 'switching off needs nothing else');

  // The same key the Psysonic apps send: the hub's documented test vector (docs/PROTOCOL.md, "Server keys").
  const VECTOR_TOKEN = '0123456789abcdef0123456789abcdef0123456789abcdef';
  assert.equal(normalizeUrl(' HTTPS://Music.Example.com/navidrome/ '), 'https://music.example.com/navidrome');
  assert.equal(
    serverKey('https://Music.Example.com:4533/navidrome/', ' Alice ', VECTOR_TOKEN),
    'aeb898a40daab0329dcebcc2a3d0fbb27614e59b05750dc805232be20a5ae3d7',
  );
  assert.notEqual(serverKey('https://music.example.com', 'alice', 'another-token-1234'), serverKey('https://music.example.com', 'alice', VECTOR_TOKEN), 'another hub, another key');

  // The apps hash the address as it was typed (they add http:// only when they connect), so a speaker
  // carries a key for every way the same address can be typed, and still none for another server.
  const speakerKeys = createSubsonic({ url: 'http://192.168.1.5:4533', user: 'Alice', password: 'x' }).serverKeys('https://Music.Example.com/', VECTOR_TOKEN);
  for (const typed of ['192.168.1.5:4533', 'http://192.168.1.5:4533/', 'https://192.168.1.5:4533', 'music.example.com', 'Music.Example.com/', 'http://music.example.com']) {
    assert.ok(speakerKeys.includes(serverKey(typed, 'alice', VECTOR_TOKEN)), `an app with "${typed}" matches the speakers`);
  }
  assert.equal(speakerKeys.includes(serverKey('192.168.1.6:4533', 'alice', VECTOR_TOKEN)), false, 'another server does not match');
  assert.equal(speakerKeys.includes(serverKey('192.168.1.5:4533', 'bob', VECTOR_TOKEN)), false, 'another account does not match');
  // What answered at each address entered by hand.
  const facts = {
    speakers: [
      { name: 'Living Room', location: 'http://10.0.0.5:49152/description.xml', online: true },
      { name: 'Kitchen', location: 'http://10.0.0.4/d.xml', online: false },
    ],
    answered: new Map([['10.0.0.6', 'http://10.0.0.6:8080/dev.xml'], ['10.0.0.7', 'http://10.0.0.7/tv.xml']]),
    failed: new Map<string, 'no_answer' | 'not_speaker'>([['http://10.0.0.7/tv.xml', 'not_speaker'], ['http://10.0.0.8/gone.xml', 'no_answer']]),
    resolved: new Map([['wiim.local', '10.0.0.5']]),
    searchedFor: NO_ANSWER_AFTER_MS + 1,
  };
  assert.deepEqual(hostState('10.0.0.5', facts), { address: '10.0.0.5', state: 'found', speaker: 'Living Room' });
  assert.equal(hostState('wiim.local', facts).state, 'found', 'a host name counts by the address it stands for');
  assert.equal(hostState('http://10.0.0.5:49152/description.xml', facts).state, 'found');
  assert.deepEqual(hostState('10.0.0.4', facts), { address: '10.0.0.4', state: 'no_answer', speaker: 'Kitchen' }, 'a speaker that stopped answering');
  assert.equal(hostState('10.0.0.6', facts).state, 'looking', 'it answered and its description is being read');
  assert.equal(hostState('10.0.0.7', facts).state, 'not_speaker', 'something answered, but it is no speaker');
  assert.equal(hostState('http://10.0.0.8/gone.xml', facts).state, 'no_answer');
  assert.equal(hostState('10.0.0.9', facts).state, 'no_answer', 'nothing answered a while after the search');
  assert.equal(hostState('10.0.0.9', { ...facts, searchedFor: 1000 }).state, 'looking', 'right after the search it is too early to say');
  assert.equal(hostState('10.0.0.9', { ...facts, searchedFor: null }).state, 'looking');

  assert.deepEqual(addressForms('music.example.com:4533/nd/'), ['music.example.com:4533/nd/', 'https://music.example.com:4533/nd', 'http://music.example.com:4533/nd', 'music.example.com:4533/nd']);
}

// ---- end to end ----
const TOKEN = 'test-token-speakers-123';
const PORT = 5601;
const HUB = `http://127.0.0.1:${PORT}`;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-speakers-'));
const music = createFakeSubsonic({ port: 5602, trackSec: 40 });
const speaker = createFakeSpeaker({ port: 5603, name: 'Living Room', speed: 10 }); // a 40 s track lasts 4 s
const plain = createFakeSpeaker({ port: 5604, name: 'Old Receiver', manufacturer: 'Yamaha', model: 'RX', speed: 10, gapless: false });
await Promise.all([music.ready, speaker.ready, plain.ready]);

const srv = spawn('node', ['server/index.ts'], {
  env: { ...process.env, HUB_TOKEN: TOKEN, PORT: String(PORT), HUB_DATA_DIR: dataDir, HUB_SPEAKER_DISCOVERY: 'off', HUB_SPEAKER_SEARCH_MS: '1000' },
}) as TestProc;
srv.stderr.on('data', (d) => process.stderr.write(d));
const cleanup = () => {
  srv.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
};
process.once('exit', cleanup);
await new Promise((r) => srv.stdout.once('data', r));

const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
async function until<T>(what: string, fn: () => T | Promise<T>, ms = 8000): Promise<T> {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for: ${what}`);
    await wait(50);
  }
}
const connect = (deviceId: string, kind: string, server?: string[]) =>
  new Promise<TestSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`) as TestSocket;
    ws.inbox = [];
    ws.on('message', (d) => ws.inbox.push(JSON.parse(String(d))));
    ws.once('error', reject);
    ws.once('open', () => {
      ws.send(JSON.stringify({ t: 'hello', v: 1, token: TOKEN, deviceId, name: deviceId, kind, server }));
      resolve(ws);
    });
  });
const send = (ws: TestSocket, m: unknown) => ws.send(JSON.stringify(m));
const last = (ws: TestSocket, t: string) => [...ws.inbox].reverse().find((m) => m.t === t);
const settings = (body?: unknown) => fetch(`${HUB}/settings/speakers`, {
  method: body ? 'POST' : 'GET',
  headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
  body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, body: await r.json() as any }));

// The settings need a sign-in, and a wrong music server password is refused before anything is saved.
assert.equal((await fetch(`${HUB}/settings/speakers`)).status, 401);
const login = { enabled: true, url: music.url, user: music.user, hubUrl: HUB, hosts: [speaker.location, plain.location] };
assert.equal((await settings({ ...login, password: 'wrong' })).body.error, 'unauthorized');
assert.equal((await settings({ ...login, url: 'http://127.0.0.1:1' , password: 'x' })).body.error, 'unreachable');
assert.equal(fs.existsSync(path.join(dataDir, 'speakers.json')), false);

const keys = [serverKey(music.url, music.user, TOKEN)];
const desk = await connect('desk-0001', 'desktop', keys);
const remote = await connect('remote-01', 'web');
const saved = await settings({ ...login, password: music.password });
assert.equal(saved.status, 200);
assert.equal(saved.body.hasPassword, true);
assert.equal(JSON.stringify(saved.body).includes(music.password), false, 'the password is never sent back');
assert.equal(fs.statSync(path.join(dataDir, 'speakers.json')).mode & 0o777, 0o600, 'the saved login is readable by the hub only');

// Both speakers join as players, with their kind in brackets.
const devices = await until('speakers on the hub', () => {
  const d = last(remote, 'devices')?.devices ?? [];
  return d.filter((x) => x.kind === 'speaker').length === 2 && d;
});
const wiim = devices.find((d) => d.name === 'Living Room (WiiM)');
const receiver = devices.find((d) => d.name === 'Old Receiver (DLNA)');
assert.ok(wiim && receiver, JSON.stringify(devices));
assert.ok(wiim.server.includes(keys[0]), 'a speaker counts as the music server + account of its login');
assert.equal((await settings()).body.speakers.length, 2);

// The settings show how the connections are doing: the music server login and what answered where.
const connection = await until('the login was checked', async () => {
  const c = (await settings()).body.connection;
  return c.server.state === 'ok' && c;
});
assert.equal(connection.server.name, 'navidrome');
assert.equal(connection.server.version, '0.58.0');
assert.ok(connection.server.checkedAgo !== null && connection.server.checkedAgo < 60);
assert.equal(connection.search.multicast, false);
assert.deepEqual(connection.hosts.map((h) => [h.state, h.speaker]), [['found', 'Living Room'], ['found', 'Old Receiver']]);
assert.ok((await settings()).body.speakers.every((x) => x.online), 'both speakers answer');

// An app with the server address typed without http:// shares the speakers' account; an app on
// another account is named in the settings, since playback cannot move between it and the speakers.
const bareAddress = new URL(music.url).host;
const phone = await connect('phone-001', 'phone', [serverKey(bareAddress, music.user, TOKEN)]);
const other = await connect('other-001', 'desktop', [serverKey('http://elsewhere:4533', music.user, TOKEN)]);
assert.deepEqual((await settings()).body.otherAccount, ['other-001']);
send(other, { t: 'transfer', to: wiim.id, fresh: true }); // a song picked in the app
assert.equal((await until('the hub refuses', () => last(other, 'transfer-failed'))).reason, 'server_mismatch');
phone.close();
other.close();
await until('both left', () => !(last(remote, 'devices')?.devices ?? []).some((d) => d.id === 'phone-001' || d.id === 'other-001'));

// The desktop plays its queue (saved on the music server, as the apps do), then hands playback to the speaker.
music.state.queue = { ids: ['so-1-1', 'so-1-2', 'so-1-3'], current: 'so-1-2', position: 1000 };
send(desk, { t: 'state', state: { trackId: 'so-1-2', title: 'Northern Lights 2', positionSec: 12, durationSec: 40, playing: true } });
await wait();
send(remote, { t: 'transfer', to: wiim.id });
await until('the desktop is asked to yield', () => last(desk, 'yield'));
send(desk, { t: 'yielded', ok: true });
await until('the speaker plays', () => speaker.state.state === 'PLAYING');
assert.match(speaker.state.uri, /^http:\/\/127\.0\.0\.1:5601\/speakers\/stream\/[\w-]{24}\.mp3$/, 'the speaker streams from the hub, not from the music server');
assert.equal(speaker.state.uri.includes(music.password) || speaker.state.uri.includes('t='), false, 'no credentials in the speaker link');
const fetched = await until('the speaker fetched the stream', () => speaker.state.fetched[0]);
assert.equal(fetched.status, 206, 'range requests pass through');
assert.equal(fetched.bytes, 1024);
assert.equal(fetched.type, 'audio/mpeg');
assert.match(speaker.state.meta, /Northern Lights 2/, 'the speaker shows what plays');
assert.match(speaker.state.meta, /albumArtURI>http:\/\/127\.0\.0\.1:5601\/speakers\/art\//);
// The hub seeks once the speaker really plays (many renderers ignore an earlier seek).
await until('it continues where the desktop was, not where the queue was last saved', () => speaker.position() >= 12);
const st = await until('the speaker reports playing', () => {
  const s = last(remote, 'state')?.state;
  return s?.from === wiim.id && s.playing && s;
});
assert.equal(st.trackId, 'so-1-2');
assert.equal(last(remote, 'devices').devices.find((d) => d.id === wiim.id).active, true);
const q = await until('its queue reaches the remote', () => last(remote, 'queue')?.from === wiim.id && last(remote, 'queue').queue);
assert.deepEqual(q.tracks.map((t) => t.id), ['so-1-1', 'so-1-2', 'so-1-3']);
assert.equal(q.index, 1);
assert.ok(speaker.state.nextUri.includes('/speakers/stream/'), 'the next track is lined up for gapless playback');
const art = await fetch(`http://127.0.0.1:5601${new URL(/albumArtURI>([^<]+)</.exec(speaker.state.meta)![1]).pathname}`);
assert.equal(art.headers.get('content-type'), 'image/png', 'the speaker can fetch the cover through the hub');
assert.equal((await fetch(`${HUB}/speakers/stream/${'x'.repeat(24)}`)).status, 404, 'an unknown ticket gets nothing');

// The remote controls it as usual.
send(remote, { t: 'command', to: wiim.id, action: 'pause' });
await until('paused', () => speaker.state.state === 'PAUSED_PLAYBACK');
await until('pause reported', () => last(remote, 'state')?.state.playing === false);
send(remote, { t: 'command', to: wiim.id, action: 'toggle' });
await until('playing again', () => speaker.state.state === 'PLAYING');
send(remote, { t: 'command', to: wiim.id, action: 'volume', args: { volume: 0.55 } });
await until('volume set', () => speaker.state.volume === 55);
send(remote, { t: 'command', to: wiim.id, action: 'seek', args: { positionSec: 5 } });
await until('seeked', () => speaker.position() < 12);

// Gapless: the speaker moves on by itself, the hub notices and lines up the one after.
await until('the speaker moved on to track 3', () => last(remote, 'state')?.state.trackId === 'so-1-3', 10_000);
assert.ok(speaker.state.uri.includes('/speakers/stream/'));
assert.equal(speaker.state.calls.filter((c) => c === 'SetAVTransportURI').length, 1, 'no new track was loaded: the speaker went on by itself');
await until('the position was saved to the music server', () => music.state.queue.current === 'so-1-3');
await until('the end of the queue stops playback', () => last(remote, 'state')?.state.playing === false && speaker.state.state === 'STOPPED', 10_000);

// Playing an album from the library replaces the queue and starts it; previous and next work.
send(remote, { t: 'command', to: wiim.id, action: 'playItem', args: { kind: 'album', id: 'al-2', mode: 'play', index: 1 } });
await until('the album plays from its second track', () => last(remote, 'state')?.state.trackId === 'so-2-2' && speaker.state.state === 'PLAYING');
send(remote, { t: 'command', to: wiim.id, action: 'next' });
await until('next', () => last(remote, 'state')?.state.trackId === 'so-2-3');
send(remote, { t: 'command', to: wiim.id, action: 'playIndex', args: { index: 0, trackId: 'so-2-1' } });
await until('play position 0', () => last(remote, 'state')?.state.trackId === 'so-2-1');
send(remote, { t: 'command', to: wiim.id, action: 'pause' });
await until('paused', () => speaker.state.state === 'PAUSED_PLAYBACK');

// Queue edits from a remote: applied, saved to the music server, and the others told to pull it.
desk.inbox.length = 0;
send(remote, { t: 'command', to: wiim.id, action: 'queueAdd', args: { batch: 'b1', part: 1, parts: 2, mode: 'end', ids: ['so-1-4'] } });
send(remote, { t: 'command', to: wiim.id, action: 'queueAdd', args: { batch: 'b1', part: 0, parts: 2, mode: 'end', ids: ['so-1-1', 'nope'] } });
await until('added', () => last(remote, 'queue')?.queue.total === 6);
assert.deepEqual(last(remote, 'queue').queue.tracks.slice(4).map((t) => t.id), ['so-1-1', 'so-1-4'], 'the parts of an add are put back together, unknown ids skipped');
send(remote, { t: 'command', to: wiim.id, action: 'moveQueue', args: { from: 5, to: 1, trackId: 'so-1-4' } });
send(remote, { t: 'command', to: wiim.id, action: 'removeQueue', args: { i: [3], id: ['so-2-4'] } });
await until('moved and removed', () => last(remote, 'queue')?.queue.tracks.map((t) => t.id).join() === 'so-2-1,so-1-4,so-2-2,so-2-3,so-1-1');
await until('saved', () => music.state.queue.ids.join() === 'so-2-1,so-1-4,so-2-2,so-2-3,so-1-1');
await until('the desktop is told the queue changed', () => last(desk, 'queue-changed')?.from === wiim.id);
send(remote, { t: 'command', to: wiim.id, action: 'repeat', args: { value: 'all' } });
send(remote, { t: 'command', to: wiim.id, action: 'shuffle', args: { value: true } });
await until('repeat and shuffle reported', () => {
  const s = last(remote, 'state')?.state;
  return s?.repeat === 'all' && s.shuffle === true;
});

// The remote can browse the library through the speaker, like through an app.
send(remote, { t: 'browse', to: wiim.id, rid: 'r1', req: { kind: 'album', id: 'al-1' } });
const br = await until('a browse answer', () => last(remote, 'browse-result'));
assert.equal(br.from, wiim.id);
assert.equal(br.result.item.name, 'Northern Lights');
assert.equal(br.result.songs.length, 4);

// Back to the desktop: the speaker pauses and saves the queue and position first.
send(remote, { t: 'command', to: wiim.id, action: 'play' });
await until('playing', () => speaker.state.state === 'PLAYING');
send(remote, { t: 'transfer', to: 'desk-0001' });
const tk = await until('the desktop takes over', () => last(desk, 'takeover'));
assert.equal(speaker.state.state, 'PAUSED_PLAYBACK');
assert.equal(tk.state.from, wiim.id);
assert.equal(music.state.queue.current, tk.state.trackId, 'the saved queue is at the track the speaker was playing');
assert.ok(music.state.queue.position > 0);

// A speaker without gapless support: the hub starts each next track itself.
music.state.queue = { ids: ['so-2-1', 'so-2-2'], current: 'so-2-1', position: 25_000 };
send(desk, { t: 'state', state: { trackId: 'so-2-1', positionSec: 25, durationSec: 40, playing: false } });
desk.inbox.length = 0;
send(remote, { t: 'transfer', to: receiver.id, fresh: false });
await until('the desktop is asked to yield', () => last(desk, 'yield'));
send(desk, { t: 'yielded', ok: true });
await until('the receiver plays', () => plain.state.state === 'PLAYING');
await until('the receiver moved on to the next track', () => last(remote, 'state')?.state.trackId === 'so-2-2' && plain.state.state === 'PLAYING', 10_000);
assert.equal(plain.state.calls.filter((c) => c === 'SetAVTransportURI').length, 2);
await until('a scrobble was sent for the track that played to the end', () => music.state.scrobbles.some((s) => s.submission));

// The speaker's own app takes over (something else plays): the hub stops counting it as playing.
plain.state.uri = 'http://radio.example/live.mp3';
await until('the hub sees the speaker is no longer ours', () => {
  const s = last(remote, 'state')?.state;
  return s?.from === receiver.id && s.playing === false;
}, 10_000);

// "Test connection" signs in with the login as typed, without saving it.
const tryLogin = (body: object) => settings({ test: true, ...body }).then((r) => r.body);
assert.deepEqual(await tryLogin({ url: music.url, user: music.user, password: music.password }), { ok: true, name: 'navidrome', version: '0.58.0' });
assert.equal((await tryLogin({ url: music.url, user: music.user, password: 'wrong' })).error, 'unauthorized');
assert.equal((await tryLogin({ url: 'http://127.0.0.1:1', user: music.user, password: 'x' })).error, 'unreachable');
assert.equal((await tryLogin({ url: music.url, user: music.user, password: '' })).ok, true, 'an empty password means the saved one');
assert.equal(
  (await tryLogin({ url: music.url.replace('127.0.0.1', 'localhost'), user: music.user, password: '' })).error,
  'missing_password',
  'the saved password is never tried on another address',
);
assert.equal((await settings()).body.url, music.url, 'a test saves nothing');

// A password changed on the music server shows at the next check ("Check now" checks at once).
music.setPassword('changed');
const failedCheck = (await settings({ search: true })).body.connection.server;
assert.deepEqual([failedCheck.state, failedCheck.error], ['error', 'unauthorized']);
music.setPassword('demo-password');

// An address where nothing answers is reported as such.
await settings({ ...login, hosts: [speaker.location, '127.0.0.9'] });
const silent = await until('nothing answered at 127.0.0.9', async () => {
  const h = (await settings()).body.connection.hosts.find((x) => x.address === '127.0.0.9');
  return h?.state === 'no_answer' && h;
});
assert.equal(silent.speaker, undefined);

// Switching speakers off takes them off the hub.
const off = await settings({ enabled: false });
assert.equal(off.status, 200);
await until('speakers left', () => !(last(remote, 'devices')?.devices ?? []).some((d) => d.kind === 'speaker'));
assert.equal((await settings()).body.hasPassword, true, 'switching off keeps the login for next time');

// A hello claiming to be a speaker is just a desktop.
const fake = await connect('fake-0001', 'speaker');
await until('joined', () => last(fake, 'welcome'));
assert.equal(last(fake, 'welcome').devices.find((d) => d.id === 'fake-0001').kind, 'desktop');

for (const ws of [desk, remote, fake]) ws.close();
await Promise.all([music.close(), speaker.close(), plain.close()]);
console.log('speaker tests passed');
cleanup();
process.exit(0);
