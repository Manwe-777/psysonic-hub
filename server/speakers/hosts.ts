// What answered at each speaker address entered under Advanced, for the Settings page.
import net from 'node:net';

import type { SpeakerHostState } from '../../shared/protocol.ts';

/** An address that has not answered this long after the first search counts as not answering. */
export const NO_ANSWER_AFTER_MS = 4000;

export interface HostFacts {
  /** The speakers on the hub: their name, the link to their description, and whether they still answer. */
  speakers: { name: string; location: string; online: boolean }[];
  /** Address that answered a search -> the description link it gave. */
  answered: Map<string, string>;
  /** Description link -> why it is no speaker the hub can play on. */
  failed: Map<string, 'no_answer' | 'not_speaker'>;
  /** Host name entered -> the address it stands for. */
  resolved: Map<string, string>;
  /** Milliseconds since the first search went out; null before it. */
  searchedFor: number | null;
}

const bare = (host: string) => host.replace(/^\[|\]$/g, '');
const hostOf = (link: string) => {
  try { return bare(new URL(link).hostname); } catch { return ''; }
};

/** The state of one entered address: an IP address or host name, or the link to a device description. */
export function hostState(entry: string, f: HostFacts): { address: string; state: SpeakerHostState; speaker?: string } {
  const isLink = /^https?:\/\//i.test(entry);
  const host = bare(entry);
  const ip = isLink ? '' : net.isIP(host) ? host : f.resolved.get(host) ?? '';
  const speaker = f.speakers.find((s) => (isLink ? s.location === entry : [host, ip].includes(hostOf(s.location))));
  if (speaker) return { address: entry, state: speaker.online ? 'found' : 'no_answer', speaker: speaker.name };

  const link = isLink ? entry : f.answered.get(ip) ?? f.answered.get(host);
  if (link && f.failed.has(link)) return { address: entry, state: f.failed.get(link)! };
  if (link) return { address: entry, state: 'looking' }; // it answered; its description is being read
  if (!isLink && f.searchedFor !== null && f.searchedFor > NO_ANSWER_AFTER_MS) return { address: entry, state: 'no_answer' };
  return { address: entry, state: 'looking' };
}
