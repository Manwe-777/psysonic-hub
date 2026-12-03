import { useState } from 'react';

import { EQ_THROTTLE_MS } from '../constants.ts';
import { hub } from '../hub/HubConnection.ts';
import type { Device, PlayerEq } from '../types.ts';
import { useThrottled } from './useThrottled.ts';

/**
 * A player's equalizer as the page shows it: what the player reported, or the value being dragged.
 * `drag` sends at most one command per EQ_THROTTLE_MS; `commit` sends right away (a release, a switch, a preset);
 * `cancel` drops the dragged value (the pointer was cancelled or the slider lost focus).
 */
export function useEqControl(device: Device): {
  eq: PlayerEq | undefined;
  drag: (eq: PlayerEq) => void;
  commit: (eq: PlayerEq) => void;
  cancel: () => void;
} {
  const [draft, setDraft] = useState<PlayerEq | null>(null);
  const send = useThrottled((eq: PlayerEq) => hub.commandTo(device.id, 'eq', { ...eq }), EQ_THROTTLE_MS);

  return {
    eq: draft ?? device.eq,
    drag: (eq) => {
      setDraft(eq);
      send.push(eq);
    },
    commit: (eq) => {
      send.flush(eq);
      setDraft(null);
    },
    cancel: () => setDraft(null),
  };
}
