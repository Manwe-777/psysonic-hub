import type { SpeakerForm, SpeakerStatus } from '../types.ts';

const NOTHING_SAVED: Pick<SpeakerStatus, 'enabled' | 'url' | 'user' | 'appUrl' | 'hubUrl' | 'hosts'> = {
  enabled: false,
  url: '',
  user: '',
  appUrl: '',
  hubUrl: '',
  hosts: [],
};

/** The settings form filled from what the hub has saved (the password is never sent back). */
export function speakerForm(status: SpeakerStatus | null): SpeakerForm {
  const { enabled, url, user, appUrl, hubUrl, hosts } = status ?? NOTHING_SAVED;
  return { enabled, url, user, password: '', appUrl, hubUrl, hosts: hosts.join('\n') };
}
