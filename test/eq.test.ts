// Players' equalizers: reported, shown in the device list, controlled from a remote, and given
// back to a player that restarts with its default.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import WebSocket from 'ws';

import { cleanEq } from '../server/eq.ts';
import type { TestProc, TestSocket } from './types.ts';

const TOKEN = 'test-token-1234567890';
const PORT = 5598;
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hub-eq-'));
const FLAT = { enabled: false, preGain: 0, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preset: 'Flat' };
const ROCK = { enabled: true, preGain: -3, gains: [4, 3, 1, 0, -1, -1, 1, 3, 4, 4], preset: 'Rock' };

// ---- what a player may report ----
assert.deepEqual(cleanEq(ROCK), ROCK);
assert.equal(cleanEq({ ...ROCK, gains: [1, 2, 3] }), null, 'needs all ten bands');
assert.equal(cleanEq({ ...ROCK, gains: [...ROCK.gains.slice(0, 9), 'loud'] }), null, 'bands are numbers');
assert.equal(cleanEq({ ...ROCK, enabled: 'yes' }), null);
assert.equal(cleanEq([1, 2]), null);
const wild = cleanEq({ enabled: true, preGain: 99, gains: [40, -40, 0.123, 0, 0, 0, 0, 0, 0, 0], preset: '  ', extra: 1 });
assert.deepEqual(wild, { enabled: true, preGain: 6, gains: [12, -12, 0.1, 0, 0, 0, 0, 0, 0, 0], preset: null }, 'clamped, extra fields dropped');

// ---- through a running hub ----
let srv: TestProc;
const start = async () => {
  srv = spawn('node', ['server/index.ts'], {
    env: { ...process.env, HUB_TOKEN: TOKEN, PORT: String(PORT), HUB_DATA_DIR: dataDir },
  }) as TestProc;
  await new Promise((r) => srv.stdout.once('data', r));
};
const stop = async () => {
  const exited = new Promise((r) => srv.once('exit', r));
  srv.kill();
  await exited;
};
process.once('exit', () => srv?.kill());

const connect = (deviceId: string, kind: string) =>
  new Promise<TestSocket>((resolve, reject) => {
    const ws = new WebSocket(`ws://127.0.0.1:${PORT}/ws`) as TestSocket;
    ws.inbox = [];
    ws.on('message', (d) => ws.inbox.push(JSON.parse(String(d))));
    ws.once('error', reject);
    ws.once('open', () => {
      ws.closed = new Promise((r) => ws.once('close', r));
      ws.send(JSON.stringify({ t: 'hello', v: 1, token: TOKEN, deviceId, name: deviceId, kind }));
      resolve(ws);
    });
  });
const wait = (ms = 150) => new Promise((r) => setTimeout(r, ms));
const last = (ws: TestSocket, t: string) => [...ws.inbox].reverse().find((m) => m.t === t);
const eqOf = (ws: TestSocket, id: string) => last(ws, 'devices')?.devices.find((d: { id: string }) => d.id === id)?.eq;

await start();
const remote = await connect('web-remote', 'web');
const box = await connect('headless-box', 'desktop');
const desk = await connect('desk-0001', 'desktop');
await wait();

// A player without an EQ message has none in the list.
assert.equal(eqOf(remote, 'desk-0001'), undefined);

// A player starting fresh: the hub has nothing for it, so its own EQ is kept and shown.
box.send(JSON.stringify({ t: 'eq', eq: FLAT, init: true }));
await wait();
assert.deepEqual(eqOf(remote, 'headless-box'), FLAT);
assert.equal(last(box, 'command'), undefined, 'nothing to give back yet');

// A remote's change reaches that player only; the player confirms and everyone sees it.
remote.send(JSON.stringify({ t: 'command', to: 'headless-box', action: 'eq', args: ROCK }));
await wait();
assert.deepEqual(last(box, 'command'), { t: 'command', from: 'web-remote', action: 'eq', args: ROCK });
assert.equal(last(desk, 'command'), undefined);
box.send(JSON.stringify({ t: 'eq', eq: ROCK }));
await wait();
assert.deepEqual(eqOf(desk, 'headless-box'), ROCK);

// A remote can't report an EQ for itself.
remote.send(JSON.stringify({ t: 'eq', eq: ROCK, init: false }));
await wait();
assert.equal(eqOf(desk, 'web-remote'), undefined);

await wait(600); // the EQ is saved half a second after it changed
const saved = JSON.parse(fs.readFileSync(path.join(dataDir, 'eq.json'), 'utf8'));
assert.deepEqual(saved['headless-box'], ROCK, 'remembered on disk');

// The player restarts with its default: the hub gives it its EQ back...
box.close();
await stop();
await start();
const remote2 = await connect('web-remote', 'web');
const box2 = await connect('headless-box', 'desktop');
await wait();
box2.send(JSON.stringify({ t: 'eq', eq: FLAT, init: true }));
await wait();
assert.deepEqual(last(box2, 'command'), { t: 'command', from: 'hub', action: 'eq', args: ROCK });
assert.deepEqual(eqOf(remote2, 'headless-box'), ROCK, 'the remote shows the EQ the player is about to use');

// ...but an EQ changed on the player itself (not at start) is taken as the new one.
box2.inbox.length = 0;
box2.send(JSON.stringify({ t: 'eq', eq: FLAT }));
await wait();
assert.equal(last(box2, 'command'), undefined);
assert.deepEqual(eqOf(remote2, 'headless-box'), FLAT);

// Reconnecting with the EQ the hub remembers: nothing to send.
box2.close();
await wait();
const box3 = await connect('headless-box', 'desktop');
await wait();
box3.send(JSON.stringify({ t: 'eq', eq: FLAT, init: true }));
await wait();
assert.equal(last(box3, 'command'), undefined);

await stop();
fs.rmSync(dataDir, { recursive: true, force: true });
console.log('eq: ok');
process.exit(0);
