// A pretend music server (Subsonic API, the parts the hub's speakers use), for tests and for trying
// speakers without Navidrome.
//   node tools/fakesubsonic.ts [port]       user "demo", password "demo-password"
// Two albums of short tracks; streams are a few kilobytes of noise with Range support.
import crypto from 'node:crypto';
import http from 'node:http';
import { pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

export interface FakeSubsonicOptions { port: number; user?: string; password?: string; trackSec?: number; log?: boolean }

const crcTable = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
const crc32 = (b: Buffer) => { let c = 0xffffffff; for (const x of b) c = crcTable[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
const chunk = (type: string, data: Buffer) => {
  const t = Buffer.from(type); const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(Buffer.concat([t, data])));
  return Buffer.concat([len, t, data, crc]);
};
/** A solid-colour PNG. */
function png(r: number, g: number, b: number, w = 64): Buffer {
  const rows: Buffer[] = [];
  for (let y = 0; y < w; y++) { const row = [0]; for (let x = 0; x < w; x++) row.push(r, g, Math.min(255, b + x)); rows.push(Buffer.from(row)); }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(w, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))]);
}

export function createFakeSubsonic(o: FakeSubsonicOptions) {
  const user = o.user ?? 'demo';
  let password = o.password ?? 'demo-password';
  const sec = o.trackSec ?? 30;
  const albums = [
    { id: 'al-1', name: 'Northern Lights', artist: 'The Fakes', artistId: 'ar-1', coverArt: 'al-1', year: 2021 },
    { id: 'al-2', name: 'Static Bloom', artist: 'Null Island', artistId: 'ar-2', coverArt: 'al-2', year: 2024 },
  ];
  const songs = albums.flatMap((a, ai) => Array.from({ length: 4 }, (_, i) => ({
    id: `so-${ai + 1}-${i + 1}`, title: `${a.name} ${i + 1}`, artist: a.artist, artistId: a.artistId, album: a.name, albumId: a.id,
    coverArt: a.coverArt, duration: sec, track: i + 1, discNumber: 1, year: a.year, contentType: 'audio/mpeg', suffix: 'mp3', isDir: false,
  })));
  const covers: Record<string, Buffer> = { 'al-1': png(40, 90, 200), 'al-2': png(200, 70, 90) };
  const audio = crypto.randomBytes(48 * 1024);
  const state = {
    queue: { ids: [] as string[], current: undefined as string | undefined, position: 0 },
    scrobbles: [] as { id: string; submission: boolean }[],
    streams: [] as string[],
    calls: [] as string[],
  };

  const ok = (res: http.ServerResponse, body: Record<string, unknown> = {}) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ 'subsonic-response': { status: 'ok', version: '1.16.1', type: 'navidrome', serverVersion: '0.58.0', openSubsonic: true, ...body } }));
  };
  const err = (res: http.ServerResponse, code: number, message: string) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ 'subsonic-response': { status: 'failed', version: '1.16.1', error: { code, message } } }));
  };
  const albumOf = (a: (typeof albums)[number]) => ({ ...a, songCount: songs.filter((s) => s.albumId === a.id).length });

  async function handle(req: http.IncomingMessage, res: http.ServerResponse) {
    const url = new URL(req.url ?? '/', 'http://x');
    let q = url.searchParams;
    if (req.method === 'POST') {
      const chunks: Buffer[] = [];
      for await (const c of req) chunks.push(c as Buffer);
      q = new URLSearchParams(Buffer.concat(chunks).toString('utf8'));
    }
    const method = url.pathname.replace(/^\/rest\//, '').replace(/\.view$/, '');
    state.calls.push(method);
    if (o.log) console.log('[fakesubsonic]', method);
    const md5 = crypto.createHash('md5').update(password + (q.get('s') ?? '')).digest('hex');
    if (q.get('u') !== user || q.get('t') !== md5) return err(res, 40, 'Wrong username or password');
    switch (method) {
      case 'ping': return ok(res);
      case 'getPlayQueue': {
        if (!state.queue.ids.length) return ok(res);
        return ok(res, { playQueue: { current: state.queue.current, position: state.queue.position, entry: state.queue.ids.map((id) => songs.find((s) => s.id === id)).filter(Boolean) } });
      }
      case 'savePlayQueue':
        state.queue = { ids: q.getAll('id'), current: q.get('current') ?? undefined, position: Number(q.get('position') ?? 0) };
        return ok(res);
      case 'getSong': {
        const s = songs.find((x) => x.id === q.get('id'));
        return s ? ok(res, { song: s }) : err(res, 70, 'not found');
      }
      case 'getAlbum': {
        const a = albums.find((x) => x.id === q.get('id'));
        return a ? ok(res, { album: { ...albumOf(a), song: songs.filter((s) => s.albumId === a.id) } }) : err(res, 70, 'not found');
      }
      case 'getAlbumList2': return ok(res, { albumList2: { album: albums.map(albumOf) } });
      case 'getArtists': return ok(res, { artists: { index: [{ name: 'N', artist: [{ id: 'ar-2', name: 'Null Island', albumCount: 1 }] }, { name: 'T', artist: [{ id: 'ar-1', name: 'The Fakes', albumCount: 1 }] }] } });
      case 'getArtist': {
        const a = albums.filter((x) => x.artistId === q.get('id'));
        return a.length ? ok(res, { artist: { id: q.get('id'), name: a[0].artist, album: a.map(albumOf) } }) : err(res, 70, 'not found');
      }
      case 'search3': {
        const term = (q.get('query') ?? '').toLowerCase();
        return ok(res, { searchResult3: { album: albums.filter((a) => a.name.toLowerCase().includes(term)).map(albumOf), song: songs.filter((s) => s.title.toLowerCase().includes(term)) } });
      }
      case 'getPlaylists': return ok(res, { playlists: { playlist: [{ id: 'pl-1', name: 'Mix', songCount: 3, duration: sec * 3 }] } });
      case 'getPlaylist': return ok(res, { playlist: { id: 'pl-1', name: 'Mix', songCount: 3, entry: [songs[0], songs[5], songs[2]] } });
      case 'scrobble':
        state.scrobbles.push({ id: q.get('id') ?? '', submission: q.get('submission') === 'true' });
        return ok(res);
      case 'getCoverArt': {
        const img = covers[q.get('id') ?? ''];
        if (!img) return err(res, 70, 'not found');
        res.writeHead(200, { 'content-type': 'image/png', 'content-length': img.length });
        return res.end(img);
      }
      case 'stream': {
        state.streams.push(q.get('id') ?? '');
        const range = /bytes=(\d+)-(\d*)/.exec(req.headers.range ?? '');
        if (range) {
          const start = Number(range[1]);
          const end = Math.min(audio.length - 1, range[2] ? Number(range[2]) : audio.length - 1);
          res.writeHead(206, { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'content-range': `bytes ${start}-${end}/${audio.length}`, 'content-length': end - start + 1 });
          return res.end(req.method === 'HEAD' ? undefined : audio.subarray(start, end + 1));
        }
        res.writeHead(200, { 'content-type': 'audio/mpeg', 'accept-ranges': 'bytes', 'content-length': audio.length });
        return res.end(req.method === 'HEAD' ? undefined : audio);
      }
      default: return err(res, 0, `unknown method ${method}`);
    }
  }

  const server = http.createServer((req, res) => void handle(req, res).catch(() => res.writeHead(500).end()));
  const ready = new Promise<void>((r) => server.listen(o.port, r));
  return {
    state, songs, ready, url: `http://127.0.0.1:${o.port}`, user,
    get password() { return password; },
    /** Change the password, as if it was changed on the server (the hub's saved login stops working). */
    setPassword: (p: string) => { password = p; },
    close() {
      server.closeAllConnections?.();
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.argv[2] || 4533);
  const s = createFakeSubsonic({ port, log: true, trackSec: 45 });
  await s.ready;
  console.log(`fake music server at ${s.url} (user "${s.user}", password "${s.password}")`);
}
