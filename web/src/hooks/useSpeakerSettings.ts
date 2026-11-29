import { useCallback, useEffect, useState } from 'react';

import { speakerSettings } from '../api/speakerSettings.ts';
import { SPEAKER_POLL_MS } from '../constants.ts';
import type { SpeakerForm, SpeakerStatus } from '../types.ts';
import { speakerBody } from '../utils/speakerBody.ts';

/**
 * The speaker settings for the Settings page: loading, saving, and checking the connections now. While `watch`
 * is on (the section is open and speakers are on), the speakers found refresh by themselves.
 * `version` changes when the saved settings do, so the form can start over from them; `saved` says the
 * last save went through.
 */
export function useSpeakerSettings(watch: boolean) {
  const [status, setStatus] = useState<SpeakerStatus | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);
  const [saved, setSaved] = useState(false);
  const [checking, setChecking] = useState(false);

  useEffect(() => {
    let cancelled = false;

    void speakerSettings().then((r) => {
      if (cancelled) return;
      if ('failed' in r) return setError(r.failed);
      setStatus(r);
      setVersion((v) => v + 1);
    });

    return () => void (cancelled = true);
  }, []);

  const enabled = status?.enabled ?? false;

  useEffect(() => {
    if (!watch || !enabled) return;

    const timer = setInterval(() => {
      void speakerSettings().then((r) => {
        if (!('failed' in r)) setStatus(r);
      });
    }, SPEAKER_POLL_MS);

    return () => clearInterval(timer);
  }, [watch, enabled]);

  const save = useCallback(async (form: SpeakerForm): Promise<void> => {
    setBusy(true);
    setSaved(false);
    const r = await speakerSettings(speakerBody(form));
    setBusy(false);

    if ('failed' in r) {
      setError(r.failed);
      return;
    }

    setError(r.error ?? '');
    setStatus(r);
    setVersion((v) => v + 1);
    setSaved(true);
  }, []);

  /** Search again and check the music server login now. */
  const check = useCallback(async () => {
    setChecking(true);
    const r = await speakerSettings({ search: true });
    setChecking(false);
    if (!('failed' in r)) setStatus(r);
  }, []);

  return { status, error, busy, saved, version, checking, save, check };
}
