import type { SpeakerConnection, StatusLine } from '../types.ts';

const capitalized = (s = '') => s.charAt(0).toUpperCase() + s.slice(1);

/** How the music server login of `user` is doing, as a status line. */
export function serverStatusLine(server: SpeakerConnection['server'], user: string): StatusLine {
  const checked = { ago: server.checkedAgo, agoKey: 'speakers.checkedAgo' };

  if (server.state === 'ok') {
    const note = [capitalized(server.name), server.version].filter(Boolean).join(' ');
    return { tone: 'ok', text: 'speakers.server.ok', params: { user }, note, ...checked };
  }

  if (server.state === 'error')
    return { tone: 'error', text: `speakers.error.${server.error ?? 'failed'}`, ...checked };
  return { tone: 'idle', text: server.state === 'checking' ? 'speakers.checking' : 'speakers.server.off', ago: null };
}
