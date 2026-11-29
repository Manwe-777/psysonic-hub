import { useCallback, useRef, useState } from 'react';

import { testSpeakerLogin } from '../api/testSpeakerLogin.ts';
import type { SpeakerForm, SpeakerLoginTest } from '../types.ts';

/**
 * "Test connection" for the speaker login form: the result of the last test, until the login is edited
 * (`clear`). A test still running when the login changes is ignored.
 */
export function useSpeakerLoginTest() {
  const [result, setResult] = useState<SpeakerLoginTest | null>(null);
  const [testing, setTesting] = useState(false);
  const run = useRef(0);

  const test = useCallback(async (form: SpeakerForm) => {
    const mine = ++run.current;
    setTesting(true);
    setResult(null);
    const r = await testSpeakerLogin(form);
    if (mine !== run.current) return;
    setTesting(false);
    setResult(r);
  }, []);

  const clear = useCallback(() => {
    run.current++;
    setTesting(false);
    setResult(null);
  }, []);

  return { result, testing, test, clear };
}
