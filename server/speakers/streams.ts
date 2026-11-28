// Audio and artwork for speakers, passed through the hub. A speaker gets a link with a random
// ticket instead of a music-server link, so the server's credentials never leave the hub and the
// speaker only has to reach the hub (the music server may sit on a network only the hub sees).
import crypto from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { Readable } from 'node:stream';

const TICKET_TTL_MS = 12 * 60 * 60 * 1000;
const MAX_TICKETS = 4000;
const MAX_STREAMS = 12;
const UPSTREAM_TIMEOUT_MS = 15_000;
const PASS_HEADERS = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];
// Some DLNA renderers refuse a stream without these.
const DLNA_HEADERS = {
  'transfermode.dlna.org': 'Streaming',
  'contentfeatures.dlna.org': 'DLNA.ORG_OP=01;DLNA.ORG_CI=0;DLNA.ORG_FLAGS=01700000000000000000000000000000',
};

interface Ticket { upstream: () => string | null; expires: number }

export const STREAM_PREFIX = '/speakers/stream/';
export const ART_PREFIX = '/speakers/art/';

export function createStreams() {
  const tickets = new Map<string, Ticket>(); // insertion order = oldest first
  let open = 0;

  /** A path a speaker may fetch once or many times for a while; `upstream` builds the real link when it does. */
  function issue(prefix: string, upstream: () => string | null, ext = ''): string {
    const now = Date.now();
    for (const [k, t] of tickets) {
      if (tickets.size < MAX_TICKETS && t.expires > now) break;
      tickets.delete(k);
    }
    const id = crypto.randomBytes(18).toString('base64url');
    tickets.set(id, { upstream, expires: now + TICKET_TTL_MS });
    return `${prefix}${id}${ext}`;
  }

  /** Returns true when the request was one of ours. */
  async function handle(req: IncomingMessage, res: ServerResponse, route: string): Promise<boolean> {
    const prefix = route.startsWith(STREAM_PREFIX) ? STREAM_PREFIX : route.startsWith(ART_PREFIX) ? ART_PREFIX : null;
    if (!prefix) return false;
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405).end();
      return true;
    }
    const id = route.slice(prefix.length).replace(/\.\w{1,5}$/, ''); // a file extension helps some renderers
    const t = /^[\w-]{24}$/.test(id) ? tickets.get(id) : undefined;
    const upstream = t && t.expires > Date.now() ? t.upstream() : null;
    if (!upstream) {
      res.writeHead(404).end();
      return true;
    }
    if (open >= MAX_STREAMS) {
      res.writeHead(503, { 'retry-after': '5' }).end();
      return true;
    }
    open++;
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), UPSTREAM_TIMEOUT_MS);
    res.on('close', () => abort.abort());
    try {
      const range = req.headers.range;
      const up = await fetch(upstream, {
        method: req.method,
        headers: range ? { range } : {},
        signal: abort.signal,
      });
      clearTimeout(timer); // the timeout covers the answer, not a whole song
      const headers: Record<string, string> = { 'cache-control': 'no-store', ...(prefix === STREAM_PREFIX ? DLNA_HEADERS : {}) };
      for (const h of PASS_HEADERS) {
        const v = up.headers.get(h);
        if (v) headers[h] = v;
      }
      res.writeHead(up.status, headers);
      if (req.method === 'HEAD' || !up.body) {
        res.end();
        return true;
      }
      await new Promise<void>((resolve) => {
        const body = Readable.fromWeb(up.body as import('node:stream/web').ReadableStream);
        body.on('error', () => resolve());
        res.on('close', () => resolve());
        body.pipe(res);
      });
    } catch {
      if (!res.headersSent) res.writeHead(502);
      res.end();
    } finally {
      clearTimeout(timer);
      open--;
    }
    return true;
  }

  return { issue, handle, clear: () => tickets.clear(), get size() { return tickets.size; } };
}

export type Streams = ReturnType<typeof createStreams>;
