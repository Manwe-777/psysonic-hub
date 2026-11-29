import type { SpeakerForm, SpeakerLoginTest } from '../types.ts';
import { settingsHeaders } from './settingsHeaders.ts';

/** Asks the hub to sign in to the music server with the login as typed, without saving it. */
export async function testSpeakerLogin(
  form: Pick<SpeakerForm, 'url' | 'user' | 'password'>,
): Promise<SpeakerLoginTest> {
  try {
    const r = await fetch('/settings/speakers', {
      method: 'POST',
      headers: settingsHeaders(),
      credentials: 'same-origin',
      body: JSON.stringify({ test: true, url: form.url.trim(), user: form.user.trim(), password: form.password }),
    });
    const data = (await r.json().catch(() => ({}))) as {
      ok?: boolean;
      name?: string;
      version?: string;
      error?: string;
    };
    if (!r.ok || !data.ok) return { failed: data.error ?? 'failed' };
    return { ok: true, name: data.name, version: data.version };
  } catch {
    return { failed: 'unreachable' };
  }
}
