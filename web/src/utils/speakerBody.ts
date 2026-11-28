import type { SpeakerForm } from '../types.ts';

/**
 * What the form sends to the hub. Speaker addresses are one per line (commas and spaces also
 * separate them); an empty password keeps the saved one.
 */
export function speakerBody(form: SpeakerForm): Record<string, unknown> {
  return {
    enabled: form.enabled,
    url: form.url.trim(),
    user: form.user.trim(),
    ...(form.password ? { password: form.password } : {}),
    appUrl: form.appUrl.trim(),
    hubUrl: form.hubUrl.trim(),
    hosts: [...new Set(form.hosts.split(/[\s,]+/).filter(Boolean))],
  };
}
