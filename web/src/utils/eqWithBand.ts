import type { PlayerEq } from '../types.ts';

/** The EQ with one band moved; it no longer matches a preset. */
export function eqWithBand(eq: PlayerEq, band: number, gain: number): PlayerEq {
  return { ...eq, gains: eq.gains.map((g, i) => (i === band ? gain : g)), preset: null };
}
