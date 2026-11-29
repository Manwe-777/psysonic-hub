import { describe, expect, it } from 'vitest';

import type { SpeakerStatus } from '../types.ts';
import { speakerBody } from './speakerBody.ts';
import { speakerForm } from './speakerForm.ts';

const status: SpeakerStatus = {
  enabled: true,
  url: 'http://navidrome:4533',
  user: 'me',
  hasPassword: true,
  appUrl: '',
  hubUrl: '',
  hosts: ['192.168.1.20', 'http://192.168.1.21:49152/description.xml'],
  error: null,
  otherAccount: [],
  connection: {
    server: { state: 'ok', checkedAgo: 3 },
    search: { multicast: true, everySec: 30, lastAgo: 5 },
    hosts: [],
  },
  speakers: [],
};

describe('speaker settings form', () => {
  it('never pre-fills the password, and an untouched one keeps the saved password', () => {
    const form = speakerForm(status);

    expect(form.password).toBe('');
    expect(speakerBody(form)).not.toHaveProperty('password');
  });

  it('sends a typed password', () => {
    expect(speakerBody({ ...speakerForm(status), password: ' secret ' }).password).toBe(' secret ');
  });

  it('reads speaker addresses one per line, also split by commas or spaces, without duplicates', () => {
    const body = speakerBody({ ...speakerForm(null), hosts: '10.0.0.5\n\n10.0.0.6, 10.0.0.7 10.0.0.5\n' });

    expect(body.hosts).toEqual(['10.0.0.5', '10.0.0.6', '10.0.0.7']);
  });

  it('shows saved addresses one per line and sends them back unchanged', () => {
    const form = speakerForm(status);

    expect(form.hosts).toBe('192.168.1.20\nhttp://192.168.1.21:49152/description.xml');
    expect(speakerBody(form).hosts).toEqual(status.hosts);
  });

  it('trims addresses and the user name', () => {
    const body = speakerBody({ ...speakerForm(null), url: '  http://n:4533 ', user: ' me ' });

    expect(body.url).toBe('http://n:4533');
    expect(body.user).toBe('me');
  });
});
