// UPnP AV media renderers (WiiM, DLNA speakers and receivers): the device description, SOAP
// control of AVTransport and RenderingControl, and DIDL-Lite metadata for what they play.
// Only the handful of actions a player needs; no XML library, the documents are small and fixed.

const SOAP_TIMEOUT_MS = 5000;
const DESC_TIMEOUT_MS = 5000;
const DESC_MAX_BYTES = 256 * 1024;

export const AVT = 'urn:schemas-upnp-org:service:AVTransport:1';
export const RC = 'urn:schemas-upnp-org:service:RenderingControl:1';

// ---- XML ----
export const xmlEscape = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;');

export const xmlUnescape = (s: string) =>
  s.replace(/&(lt|gt|quot|apos|amp|#(\d+)|#x([0-9a-f]+));/gi, (all, name: string, dec?: string, hex?: string) => {
    if (dec) return String.fromCodePoint(Number(dec));
    if (hex) return String.fromCodePoint(parseInt(hex, 16));
    return ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' } as Record<string, string>)[name.toLowerCase()] ?? all;
  });

const tagRe = (tag: string, flags = 'i') => new RegExp(`<(?:[\\w.-]+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:[\\w.-]+:)?${tag}\\s*>`, flags);

/** The text of the first `<tag>` (any namespace prefix), unescaped; undefined when missing. */
export function tagText(xml: string, tag: string): string | undefined {
  const m = tagRe(tag).exec(xml);
  return m ? xmlUnescape(m[1].trim()) : undefined;
}

/** The inner XML of every `<tag>` block. */
export const tagBlocks = (xml: string, tag: string): string[] => [...xml.matchAll(tagRe(tag, 'gi'))].map((m) => m[1]);

// ---- time ----
/** "H:MM:SS" for UPnP (fractions are dropped; renderers disagree on them). */
export function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  return `${Math.floor(s / 3600)}:${String(Math.floor((s % 3600) / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** Seconds from "H:MM:SS(.fff)"; null for "NOT_IMPLEMENTED" or junk. */
export function parseTime(v: string | undefined): number | null {
  const m = /^(\d+):(\d{1,2}):(\d{1,2})(?:\.(\d+))?$/.exec((v ?? '').trim());
  if (!m) return null;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]) + (m[4] ? Number(`0.${m[4]}`) : 0);
}

// ---- device description ----
export interface ServiceRef { type: string; controlUrl: string }
export interface RendererInfo {
  udn: string;
  name: string;
  manufacturer: string;
  model: string;
  location: string;
  avTransport: ServiceRef;
  renderingControl: ServiceRef | null;
}

/** What a device description says, or null when it is not a renderer we can drive (no AVTransport). */
export function parseDescription(xml: string, location: string): RendererInfo | null {
  const base = tagText(xml, 'URLBase') || location;
  let host: string;
  try { host = new URL(location).host; } catch { return null; }
  // Control requests only ever go to the device that described itself, never to another address it names.
  const resolve = (u: string) => {
    try {
      const url = new URL(u, base);
      return /^https?:$/.test(url.protocol) && url.host === host ? url.toString() : null;
    } catch { return null; }
  };
  let avTransport: ServiceRef | null = null;
  let renderingControl: ServiceRef | null = null;
  for (const block of tagBlocks(xml, 'service')) {
    const type = tagText(block, 'serviceType') ?? '';
    const control = resolve(tagText(block, 'controlURL') ?? '');
    if (!control) continue;
    if (!avTransport && /:service:AVTransport:\d/.test(type)) avTransport = { type, controlUrl: control };
    if (!renderingControl && /:service:RenderingControl:\d/.test(type)) renderingControl = { type, controlUrl: control };
  }
  const udn = tagText(xml, 'UDN');
  if (!avTransport || !udn) return null;
  return {
    udn, location, avTransport, renderingControl,
    name: (tagText(xml, 'friendlyName') || 'Speaker').slice(0, 60),
    manufacturer: (tagText(xml, 'manufacturer') || '').slice(0, 60),
    model: (tagText(xml, 'modelName') || '').slice(0, 60),
  };
}

/** Fetches and parses a device description. */
export async function fetchDescription(location: string): Promise<RendererInfo | null> {
  const resp = await fetch(location, { signal: AbortSignal.timeout(DESC_TIMEOUT_MS) });
  if (!resp.ok || !resp.body) return null;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of resp.body) {
    size += chunk.length;
    if (size > DESC_MAX_BYTES) return null;
    chunks.push(Buffer.from(chunk));
  }
  return parseDescription(Buffer.concat(chunks).toString('utf8'), location);
}

/** The label shown in brackets after a speaker's name: the brand when it is a well-known one, else the protocol. */
export function speakerLabel(info: Pick<RendererInfo, 'manufacturer' | 'model' | 'name'>): string {
  const all = `${info.manufacturer} ${info.model} ${info.name}`;
  if (/wiim/i.test(all)) return 'WiiM';
  if (/linkplay|arylic|audio pro/i.test(all)) return /arylic/i.test(all) ? 'Arylic' : /audio pro/i.test(all) ? 'Audio Pro' : 'LinkPlay';
  if (/sonos/i.test(all)) return 'Sonos';
  if (/denon|heos|marantz/i.test(all)) return 'HEOS';
  if (/bluesound/i.test(all)) return 'Bluesound';
  return 'DLNA';
}

// ---- SOAP ----
export class UpnpError extends Error {
  code: number;

  constructor(code: number, message: string) {
    super(message);
    this.code = code;
  }
}

/** Calls one action; resolves to the response body (read fields with tagText). */
export async function soap(service: ServiceRef, action: string, args: Record<string, string | number>): Promise<string> {
  const body = Object.entries(args).map(([k, v]) => `<${k}>${xmlEscape(String(v))}</${k}>`).join('');
  const envelope = '<?xml version="1.0" encoding="utf-8"?>'
    + '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/" s:encodingStyle="http://schemas.xmlsoap.org/soap/encoding/">'
    + `<s:Body><u:${action} xmlns:u="${service.type}">${body}</u:${action}></s:Body></s:Envelope>`;
  let resp: Response;
  try {
    resp = await fetch(service.controlUrl, {
      method: 'POST',
      headers: { 'content-type': 'text/xml; charset="utf-8"', soapaction: `"${service.type}#${action}"` },
      body: envelope,
      signal: AbortSignal.timeout(SOAP_TIMEOUT_MS),
    });
  } catch (e) {
    throw new UpnpError(-1, `${action}: ${(e as Error).message}`);
  }
  const text = await resp.text();
  if (!resp.ok) {
    const code = Number(tagText(text, 'errorCode') ?? resp.status);
    throw new UpnpError(Number.isFinite(code) ? code : resp.status, `${action}: ${tagText(text, 'errorDescription') ?? `HTTP ${resp.status}`}`);
  }
  return text;
}

// ---- DIDL-Lite ----
export interface DidlTrack {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  durationSec?: number;
  contentType?: string;
}

/** Metadata for SetAVTransportURI: renderers show it and use protocolInfo to decide whether they can play the stream. */
export function didl(track: DidlTrack, url: string, coverUrl?: string): string {
  const mime = track.contentType && /^audio\/[\w.+-]+$/.test(track.contentType) ? track.contentType : 'audio/mpeg';
  const duration = track.durationSec ? ` duration="${formatTime(track.durationSec)}.000"` : '';
  const art = coverUrl ? `<upnp:albumArtURI>${xmlEscape(coverUrl)}</upnp:albumArtURI>` : '';
  return '<DIDL-Lite xmlns="urn:schemas-upnp-org:metadata-1-0/DIDL-Lite/" xmlns:dc="http://purl.org/dc/elements/1.1/"'
    + ' xmlns:upnp="urn:schemas-upnp-org:metadata-1-0/upnp/">'
    + `<item id="${xmlEscape(track.id)}" parentID="0" restricted="1">`
    + `<dc:title>${xmlEscape(track.title || 'Unknown')}</dc:title>`
    + (track.artist ? `<upnp:artist>${xmlEscape(track.artist)}</upnp:artist><dc:creator>${xmlEscape(track.artist)}</dc:creator>` : '')
    + (track.album ? `<upnp:album>${xmlEscape(track.album)}</upnp:album>` : '')
    + art
    + '<upnp:class>object.item.audioItem.musicTrack</upnp:class>'
    + `<res protocolInfo="http-get:*:${mime}:*"${duration}>${xmlEscape(url)}</res>`
    + '</item></DIDL-Lite>';
}

// ---- renderer control ----
export type TransportState = 'PLAYING' | 'PAUSED_PLAYBACK' | 'STOPPED' | 'TRANSITIONING' | 'NO_MEDIA_PRESENT' | string;
export interface PositionInfo { trackUri: string; relSec: number | null; durationSec: number | null }

export function createRenderer(info: RendererInfo) {
  const avt = info.avTransport;
  const rc = info.renderingControl;
  const I = { InstanceID: 0 };

  return {
    info,
    setUri: (url: string, meta: string) => soap(avt, 'SetAVTransportURI', { ...I, CurrentURI: url, CurrentURIMetaData: meta }),
    setNextUri: (url: string, meta: string) => soap(avt, 'SetNextAVTransportURI', { ...I, NextURI: url, NextURIMetaData: meta }),
    play: () => soap(avt, 'Play', { ...I, Speed: 1 }),
    pause: () => soap(avt, 'Pause', I),
    stop: () => soap(avt, 'Stop', I),
    seek: (sec: number) => soap(avt, 'Seek', { ...I, Unit: 'REL_TIME', Target: formatTime(sec) }),
    async transport(): Promise<TransportState> {
      return tagText(await soap(avt, 'GetTransportInfo', I), 'CurrentTransportState') ?? 'STOPPED';
    },
    async position(): Promise<PositionInfo> {
      const r = await soap(avt, 'GetPositionInfo', I);
      return { trackUri: tagText(r, 'TrackURI') ?? '', relSec: parseTime(tagText(r, 'RelTime')), durationSec: parseTime(tagText(r, 'TrackDuration')) };
    },
    /** 0 to 1, or null when the speaker has no volume control. */
    async volume(): Promise<number | null> {
      if (!rc) return null;
      const v = Number(tagText(await soap(rc, 'GetVolume', { ...I, Channel: 'Master' }), 'CurrentVolume'));
      return Number.isFinite(v) ? Math.min(1, Math.max(0, v / 100)) : null;
    },
    async setVolume(v: number) {
      if (rc) await soap(rc, 'SetVolume', { ...I, Channel: 'Master', DesiredVolume: Math.round(Math.min(1, Math.max(0, v)) * 100) });
    },
  };
}

export type Renderer = ReturnType<typeof createRenderer>;
