import type { SpeakerHostState, StatusTone } from '../types.ts';

const TONES: Record<SpeakerHostState, StatusTone> = {
  found: 'ok',
  looking: 'idle',
  no_answer: 'error',
  not_speaker: 'warn',
};

/** The dot colour for an address entered under Advanced. */
export function hostTone(state: SpeakerHostState): StatusTone {
  return TONES[state];
}
