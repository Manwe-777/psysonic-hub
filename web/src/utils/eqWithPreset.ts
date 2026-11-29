import { EQ_PRESETS } from '../constants.ts';
import type { PlayerEq } from '../types.ts';

/** The EQ with a built-in preset's bands (unchanged for an unknown name), like choosing it in Psysonic. */
export function eqWithPreset(eq: PlayerEq, name: string): PlayerEq {
  const preset = EQ_PRESETS.find((p) => p.name === name);
  return preset ? { ...eq, gains: [...preset.gains], preset: preset.name } : eq;
}
