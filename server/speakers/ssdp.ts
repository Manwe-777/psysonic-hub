// SSDP discovery of media renderers: a multicast search on the local network, plus a direct
// (unicast) search of addresses the user entered, which also works from inside a Docker bridge network.
import dgram from 'node:dgram';

const SSDP_ADDR = '239.255.255.250';
const SSDP_PORT = 1900;
const TARGET = 'urn:schemas-upnp-org:device:MediaRenderer:1';

/** `from`: the address the answer came from (empty for links entered by hand). */
export interface Found { location: string; usn: string; from?: string }

/** The headers of an SSDP response or announcement, with lower-case names. */
export function parseSsdp(msg: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of msg.split(/\r?\n/).slice(1)) {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim().toLowerCase()] = line.slice(i + 1).trim();
  }
  return out;
}

/** A renderer answer worth looking at: a media renderer (or any root device) with an http(s) description. */
export function foundFrom(msg: string): Found | null {
  const first = msg.slice(0, msg.indexOf('\n')).toUpperCase();
  const h = parseSsdp(msg);
  if (first.startsWith('NOTIFY') && h.nts && h.nts !== 'ssdp:alive') return null;
  const kind = h.st || h.nt || '';
  if (!/MediaRenderer|upnp:rootdevice/i.test(kind)) return null;
  if (!/^https?:\/\//i.test(h.location || '')) return null;
  return { location: h.location, usn: h.usn || h.location };
}

const searchMessage = (host: string) => Buffer.from(
  'M-SEARCH * HTTP/1.1\r\n'
  + `HOST: ${host}:${SSDP_PORT}\r\n`
  + 'MAN: "ssdp:discover"\r\n'
  + 'MX: 2\r\n'
  + `ST: ${TARGET}\r\n\r\n`,
);

/**
 * Searches every `intervalMs` and reports each answer through `onFound` (the caller deduplicates).
 * `hosts()` lists addresses to search directly. Returns { search, stop }.
 */
export function createDiscovery({ onFound, hosts, intervalMs = 30_000, multicast = true }: {
  onFound: (f: Found) => void;
  hosts: () => string[];
  intervalMs?: number;
  multicast?: boolean;
}) {
  const sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
  let ready = false;
  let firstAt: number | null = null;
  let lastAt: number | null = null;
  sock.on('message', (buf, rinfo) => {
    const f = foundFrom(buf.toString('utf8', 0, Math.min(buf.length, 4096)));
    if (f) onFound({ ...f, from: rinfo.address });
  });
  sock.on('error', (e) => console.warn(`[speakers] discovery: ${e.message}`));

  const send = (host: string) => {
    if (!ready) return;
    sock.send(searchMessage(host === SSDP_ADDR ? SSDP_ADDR : host), SSDP_PORT, host, () => {});
  };
  const search = () => {
    if (!ready) return;
    lastAt = Date.now();
    firstAt ??= lastAt;
    if (multicast) send(SSDP_ADDR);
    for (const h of hosts()) send(h);
  };
  sock.bind(0, () => {
    ready = true;
    try { sock.setMulticastTTL(2); } catch { /* not fatal */ }
    search();
  });
  const timer = setInterval(search, intervalMs);
  timer.unref();

  return {
    search,
    /** When the first and the latest search went out (null before the first). */
    get firstAt() { return firstAt; },
    get lastAt() { return lastAt; },
    stop() {
      clearInterval(timer);
      try { sock.close(); } catch { /* already closed */ }
    },
  };
}
