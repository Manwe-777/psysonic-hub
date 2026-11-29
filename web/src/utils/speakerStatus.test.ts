import { describe, expect, it } from 'vitest';

import { hostTone } from './hostTone.ts';
import { relativeTime } from './relativeTime.ts';
import { searchStatusLine } from './searchStatusLine.ts';
import { serverStatusLine } from './serverStatusLine.ts';

describe('speaker status lines', () => {
  it('a working login names the account and the server, and when it was checked', () => {
    const line = serverStatusLine({ state: 'ok', name: 'navidrome', version: '0.58.0', checkedAgo: 12 }, 'demo');
    expect(line).toMatchObject({ tone: 'ok', params: { user: 'demo' }, note: 'Navidrome 0.58.0', ago: 12 });
  });

  it('a refused login shows the same reason a save would', () => {
    const line = serverStatusLine({ state: 'error', error: 'unauthorized', checkedAgo: 3 }, 'demo');
    expect(line).toMatchObject({ tone: 'error', text: 'speakers.error.unauthorized', ago: 3 });
  });

  it('a server that does not say its name or version still reads as signed in', () => {
    expect(serverStatusLine({ state: 'ok', checkedAgo: 0 }, 'demo').note).toBe('');
  });

  it('while the first check runs nothing is shown as broken', () => {
    expect(serverStatusLine({ state: 'checking', checkedAgo: null }, 'demo')).toMatchObject({
      tone: 'idle',
      ago: null,
    });
  });

  it('speakers found count as fine; none after a search is worth a look; none before it is only starting', () => {
    const search = { multicast: true, everySec: 30, lastAgo: 5 };

    expect(searchStatusLine(search, 2, 1)).toMatchObject({
      tone: 'ok',
      params: { count: 2 },
      detail: 'speakers.searchNetwork',
    });

    expect(searchStatusLine(search, 0, 0).tone).toBe('warn');
    expect(searchStatusLine({ ...search, lastAgo: null }, 0, 0).tone).toBe('idle');
  });

  it('speakers that all stopped answering are worth a look', () => {
    expect(searchStatusLine({ multicast: true, everySec: 30, lastAgo: 5 }, 1, 0).tone).toBe('warn');
  });

  it('without the network search it says only the entered addresses are asked', () => {
    expect(searchStatusLine({ multicast: false, everySec: 30, lastAgo: 5 }, 1, 1).detail).toBe('speakers.searchHosts');
  });

  it('an address with no answer is an error, one with something else there only a warning', () => {
    expect(hostTone('no_answer')).toBe('error');
    expect(hostTone('not_speaker')).toBe('warn');
    expect(hostTone('found')).toBe('ok');
  });
});

describe('relativeTime', () => {
  it('says seconds, then minutes, then hours', () => {
    expect(relativeTime(12, 'en')).toBe('12 seconds ago');
    expect(relativeTime(0, 'en')).toBe('0 seconds ago');
    expect(relativeTime(125, 'en')).toBe('2 minutes ago');
    expect(relativeTime(7300, 'en')).toBe('2 hours ago');
  });

  it('speaks the page language', () => {
    expect(relativeTime(12, 'de')).toBe('vor 12 Sekunden');
  });
});
