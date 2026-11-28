import type { SpeakerStatus } from '../types.ts';
import { pageAuthHeaders } from './pageAuth.ts';

/**
 * The speaker settings and the speakers found, or (with `body`) saving them or searching again.
 * `failed` holds the reason when the hub refused (e.g. the music server login was wrong).
 */
export async function speakerSettings(body?: Record<string, unknown>): Promise<SpeakerStatus | { failed: string }> {
  try {
    const r = await fetch('/settings/speakers', {
      method: body ? 'POST' : 'GET',
      headers: pageAuthHeaders(),
      credentials: 'same-origin',
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    const data = (await r.json().catch(() => ({}))) as Partial<SpeakerStatus> & { error?: string };
    if (!r.ok || !Array.isArray(data.speakers)) return { failed: data.error ?? 'failed' };
    return data as SpeakerStatus;
  } catch {
    return { failed: 'unreachable' };
  }
}
