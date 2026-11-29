import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { SpeakerForm } from '../types.ts';
import { useSpeakerLoginTest } from './useSpeakerLoginTest.ts';

const form: SpeakerForm = {
  enabled: true,
  url: ' http://navidrome:4533 ',
  user: 'me',
  password: 'secret',
  appUrl: '',
  hubUrl: '',
  hosts: '',
};

/** The hub's answer to the next test, held until `answer` is called. */
function hubAnswers() {
  let answer: (status: number, body: unknown) => void = () => {};
  const fetchMock = vi.fn(
    (_url: string, _init: RequestInit) =>
      new Promise<Response>((resolve) => {
        answer = (status, body) => resolve(new Response(JSON.stringify(body), { status }));
      }),
  );
  vi.stubGlobal('fetch', fetchMock);
  return { fetchMock, answer: (status: number, body: unknown) => answer(status, body) };
}

describe('useSpeakerLoginTest', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('sends the login as typed, marked as a test, and shows what the server said', async () => {
    const hub = hubAnswers();
    const { result } = renderHook(() => useSpeakerLoginTest());

    let done!: Promise<void>;
    act(() => void (done = result.current.test(form)));
    expect(result.current.testing).toBe(true);

    expect(JSON.parse(String(hub.fetchMock.mock.calls[0]?.[1].body))).toEqual({
      test: true,
      url: 'http://navidrome:4533',
      user: 'me',
      password: 'secret',
    });

    await act(async () => {
      hub.answer(200, { ok: true, name: 'navidrome', version: '0.58.0' });
      await done;
    });

    expect(result.current).toMatchObject({
      testing: false,
      result: { ok: true, name: 'navidrome', version: '0.58.0' },
    });
  });

  it('a refused login gives the reason', async () => {
    const hub = hubAnswers();
    const { result } = renderHook(() => useSpeakerLoginTest());

    await act(async () => {
      const done = result.current.test(form);
      hub.answer(400, { error: 'unauthorized' });
      await done;
    });

    expect(result.current.result).toEqual({ failed: 'unauthorized' });
  });

  it('editing the login clears the result, and a test still running then is ignored', async () => {
    const hub = hubAnswers();
    const { result } = renderHook(() => useSpeakerLoginTest());

    await act(async () => {
      const done = result.current.test(form);
      result.current.clear();
      hub.answer(200, { ok: true });
      await done;
    });

    expect(result.current).toMatchObject({ testing: false, result: null });
  });
});
