// A pretend network speaker (UPnP AV renderer), for trying the hub's speaker support without one.
//   node tools/fakespeaker.ts [port] [name]
// It answers SSDP searches, serves a device description, and "plays" what it is given on a clock:
// it fetches the start of each stream (so a broken link shows), moves on to the next track when one
// was set (gapless), and stops at the end otherwise. Used by test/speakers.test.ts as well.
import dgram from 'node:dgram';
import http from 'node:http';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';

const AVT = 'urn:schemas-upnp-org:service:AVTransport:1';
const RC = 'urn:schemas-upnp-org:service:RenderingControl:1';

export interface FakeSpeakerOptions {
  port: number;
  name?: string;
  manufacturer?: string;
  model?: string;
  udn?: string;
  /** Seconds of playback per real second (tests run songs fast). */
  speed?: number;
  gapless?: boolean;
  ssdp?: boolean;
  log?: boolean;
}

const tag = (xml: string, name: string) => {
  const m = new RegExp(`<(?:\\w+:)?${name}[^>]*>([\\s\\S]*?)</(?:\\w+:)?${name}>`).exec(xml);
  return m ? m[1].replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&') : '';
};
const hms = (s: number) => {
  const t = Math.max(0, Math.floor(s));
  return `${Math.floor(t / 3600)}:${String(Math.floor((t % 3600) / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
};
const secs = (v: string) => {
  const m = /^(\d+):(\d+):(\d+)/.exec(v);
  return m ? Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) : 0;
};

export function createFakeSpeaker(o: FakeSpeakerOptions) {
  const name = o.name ?? 'Fake Speaker';
  const udn = o.udn ?? `uuid:fake-speaker-${o.port}`;
  const speed = o.speed ?? 1;
  const gapless = o.gapless ?? true;
  const log = (...a: unknown[]) => { if (o.log) console.log('[fakespeaker]', ...a); };

  const s = {
    state: 'NO_MEDIA_PRESENT' as string,
    uri: '', meta: '', duration: 0,
    nextUri: '', nextMeta: '',
    pos: 0, at: Date.now(),
    volume: 30,
    fetched: [] as { uri: string; status: number; bytes: number; type: string }[],
    calls: [] as string[],
  };
  const position = () => s.pos + (s.state === 'PLAYING' ? ((Date.now() - s.at) / 1000) * speed : 0);
  const setPos = (p: number) => { s.pos = p; s.at = Date.now(); };
  const durationOf = (meta: string) => secs(/duration="([^"]+)"/.exec(meta)?.[1] ?? '') || 200;

  /** Fetches the start of a stream like a real renderer would, and notes what came back. */
  async function probe(uri: string) {
    try {
      const r = await fetch(uri, { headers: { range: 'bytes=0-1023' } });
      const buf = Buffer.from(await r.arrayBuffer());
      s.fetched.push({ uri, status: r.status, bytes: buf.length, type: r.headers.get('content-type') ?? '' });
      log('fetched', r.status, buf.length, 'bytes', r.headers.get('content-type'));
    } catch (e) {
      s.fetched.push({ uri, status: 0, bytes: 0, type: '' });
      log('fetch failed', (e as Error).message);
    }
  }

  // The clock: at the end of a track move on to the next one (gapless) or stop.
  const clock = setInterval(() => {
    if (s.state !== 'PLAYING' || !s.duration || position() < s.duration) return;
    if (gapless && s.nextUri) {
      log('next track (gapless)');
      s.uri = s.nextUri; s.meta = s.nextMeta; s.duration = durationOf(s.meta);
      s.nextUri = ''; s.nextMeta = '';
      setPos(0);
      void probe(s.uri);
    } else {
      log('end of track');
      s.state = 'STOPPED';
      setPos(0);
    }
  }, 50);
  clock.unref();

  const description = (host: string) => `<?xml version="1.0"?>
<root xmlns="urn:schemas-upnp-org:device-1-0"><specVersion><major>1</major><minor>0</minor></specVersion>
<device><deviceType>urn:schemas-upnp-org:device:MediaRenderer:1</deviceType>
<friendlyName>${name}</friendlyName><manufacturer>${o.manufacturer ?? 'Linkplay'}</manufacturer>
<modelName>${o.model ?? 'WiiM Pro'}</modelName><UDN>${udn}</UDN>
<serviceList>
<service><serviceType>${AVT}</serviceType><serviceId>urn:upnp-org:serviceId:AVTransport</serviceId>
<SCPDURL>/avt.xml</SCPDURL><controlURL>/upnp/control/AVTransport1</controlURL><eventSubURL>/upnp/event/AVTransport1</eventSubURL></service>
<service><serviceType>${RC}</serviceType><serviceId>urn:upnp-org:serviceId:RenderingControl</serviceId>
<SCPDURL>/rc.xml</SCPDURL><controlURL>http://${host}/upnp/control/RenderingControl1</controlURL><eventSubURL>/upnp/event/RenderingControl1</eventSubURL></service>
</serviceList></device></root>`;

  const reply = (res: http.ServerResponse, service: string, action: string, out: Record<string, string | number> = {}) => {
    const body = Object.entries(out).map(([k, v]) => `<${k}>${String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;')}</${k}>`).join('');
    res.writeHead(200, { 'content-type': 'text/xml; charset="utf-8"' });
    res.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><u:${action}Response xmlns:u="${service}">${body}</u:${action}Response></s:Body></s:Envelope>`);
  };
  const fault = (res: http.ServerResponse, code: number, desc: string) => {
    res.writeHead(500, { 'content-type': 'text/xml; charset="utf-8"' });
    res.end(`<?xml version="1.0"?><s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>UPnPError</faultstring><detail><UPnPError xmlns="urn:schemas-upnp-org:control-1-0"><errorCode>${code}</errorCode><errorDescription>${desc}</errorDescription></UPnPError></detail></s:Fault></s:Body></s:Envelope>`);
  };

  function control(action: string, body: string, res: http.ServerResponse) {
    s.calls.push(action);
    switch (action) {
      case 'SetAVTransportURI':
        s.uri = tag(body, 'CurrentURI'); s.meta = tag(body, 'CurrentURIMetaData'); s.duration = durationOf(s.meta);
        s.nextUri = ''; s.nextMeta = '';
        s.state = 'STOPPED'; setPos(0);
        log('set uri', tag(s.meta, 'dc:title'));
        void probe(s.uri);
        return reply(res, AVT, action);
      case 'SetNextAVTransportURI':
        if (!gapless) return fault(res, 401, 'Invalid Action');
        s.nextUri = tag(body, 'NextURI'); s.nextMeta = tag(body, 'NextURIMetaData');
        log('next uri', tag(s.nextMeta, 'dc:title'));
        return reply(res, AVT, action);
      case 'Play':
        if (!s.uri) return fault(res, 701, 'Transition not available');
        setPos(position()); s.state = 'PLAYING';
        return reply(res, AVT, action);
      case 'Pause':
        setPos(position()); s.state = 'PAUSED_PLAYBACK';
        return reply(res, AVT, action);
      case 'Stop':
        s.state = 'STOPPED'; setPos(0);
        return reply(res, AVT, action);
      case 'Seek':
        setPos(secs(tag(body, 'Target')));
        return reply(res, AVT, action);
      case 'GetTransportInfo':
        return reply(res, AVT, action, { CurrentTransportState: s.state, CurrentTransportStatus: 'OK', CurrentSpeed: 1 });
      case 'GetPositionInfo':
        return reply(res, AVT, action, {
          Track: 1, TrackDuration: hms(s.duration), TrackMetaData: s.meta, TrackURI: s.uri, RelTime: hms(position()),
          AbsTime: 'NOT_IMPLEMENTED', RelCount: 2147483647, AbsCount: 2147483647,
        });
      case 'GetVolume':
        return reply(res, RC, action, { CurrentVolume: s.volume });
      case 'SetVolume':
        s.volume = Number(tag(body, 'DesiredVolume'));
        return reply(res, RC, action);
      default:
        return fault(res, 401, 'Invalid Action');
    }
  }

  const server = http.createServer((req, res) => {
    if (req.method === 'GET' && req.url === '/description.xml') {
      res.writeHead(200, { 'content-type': 'text/xml' });
      return res.end(description(req.headers.host ?? `127.0.0.1:${o.port}`));
    }
    if (req.method === 'POST' && req.url?.startsWith('/upnp/control/')) {
      const chunks: Buffer[] = [];
      req.on('data', (c) => chunks.push(c));
      req.on('end', () => {
        const action = /#(\w+)"?$/.exec(String(req.headers.soapaction ?? ''))?.[1] ?? '';
        control(action, Buffer.concat(chunks).toString('utf8'), res);
      });
      return;
    }
    res.writeHead(404).end();
  });

  // SSDP: answer searches for media renderers (multicast, and unicast to this port + 1900 when allowed).
  let ssdp: dgram.Socket | null = null;
  if (o.ssdp) {
    ssdp = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    ssdp.on('message', (msg, rinfo) => {
      const text = msg.toString();
      if (!text.startsWith('M-SEARCH') || !/MediaRenderer|ssdp:all|upnp:rootdevice/i.test(text)) return;
      const location = `http://${localIpFor(rinfo.address)}:${o.port}/description.xml`;
      const answer = `HTTP/1.1 200 OK\r\nCACHE-CONTROL: max-age=1800\r\nEXT:\r\nLOCATION: ${location}\r\nSERVER: fake/1.0 UPnP/1.0\r\nST: urn:schemas-upnp-org:device:MediaRenderer:1\r\nUSN: ${udn}::urn:schemas-upnp-org:device:MediaRenderer:1\r\n\r\n`;
      ssdp!.send(answer, rinfo.port, rinfo.address);
    });
    ssdp.on('error', (e) => log('ssdp:', e.message));
    ssdp.bind(1900, () => { try { ssdp!.addMembership('239.255.255.250'); } catch (e) { log('multicast:', (e as Error).message); } });
  }

  const ready = new Promise<void>((r) => server.listen(o.port, r));
  return {
    state: s, ready, udn,
    location: `http://127.0.0.1:${o.port}/description.xml`,
    position,
    close() {
      clearInterval(clock);
      ssdp?.close();
      server.closeAllConnections?.();
      return new Promise<void>((r) => server.close(() => r()));
    },
  };
}

/** The address of this machine on the network `peer` is on (good enough for a fake). */
function localIpFor(peer: string): string {
  if (peer === '127.0.0.1') return peer;
  return Object.values(networkInterfaces()).flat().find((i) => i && i.family === 'IPv4' && !i.internal)?.address ?? '127.0.0.1';
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const port = Number(process.argv[2] || 49152);
  const sp = createFakeSpeaker({ port, name: process.argv[3] || 'Living Room', ssdp: true, log: true });
  await sp.ready;
  console.log(`fake speaker "${process.argv[3] || 'Living Room'}" at ${sp.location} (answers SSDP on 1900)`);
}
