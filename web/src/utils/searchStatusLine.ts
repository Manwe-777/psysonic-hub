import type { SpeakerConnection, StatusLine } from '../types.ts';

/**
 * How the search for speakers is doing: how many were found (`online` of them still answer), how and when
 * it last looked.
 */
export function searchStatusLine(search: SpeakerConnection['search'], found: number, online: number): StatusLine {
  const line = {
    detail: search.multicast ? 'speakers.searchNetwork' : 'speakers.searchHosts',
    detailParams: { sec: search.everySec },
    ago: search.lastAgo,
    agoKey: 'speakers.searchedAgo',
  };
  if (found > 0)
    return { tone: online > 0 ? 'ok' : 'warn', text: 'speakers.foundCount', params: { count: found }, ...line };
  // Nothing found after a search is worth a look; before the first search it is only starting.
  return { tone: search.lastAgo === null ? 'idle' : 'warn', text: 'speakers.noneFound', ...line };
}
