import { describe, expect, it } from 'vitest';

import type { Device, PlayerEq } from '../types.ts';
import { eqPlayer } from './eqPlayer.ts';
import { eqWithBand } from './eqWithBand.ts';
import { eqWithPreset } from './eqWithPreset.ts';
import { formatDb } from './formatDb.ts';

const FLAT: PlayerEq = { enabled: true, preGain: -2, gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preset: 'Flat' };
const device = (id: string, active: boolean, eq?: PlayerEq): Device => ({
  id,
  name: id,
  kind: 'desktop',
  active,
  server: [],
  ...(eq ? { eq } : {}),
});

describe('equalizer edits', () => {
  it('moving a band changes only that band and drops the preset name', () => {
    const eq = eqWithBand(FLAT, 3, 4.5);
    expect(eq.gains).toEqual([0, 0, 0, 4.5, 0, 0, 0, 0, 0, 0]);
    expect(eq.preset).toBeNull();
    expect(eq.preGain).toBe(-2);
  });

  it('choosing a preset sets its bands and name and keeps the on switch and pre-gain', () => {
    const eq = eqWithPreset({ ...FLAT, enabled: false }, 'Rock');
    expect(eq).toEqual({ enabled: false, preGain: -2, gains: [4, 3, 1, 0, -1, -1, 1, 3, 4, 4], preset: 'Rock' });
  });

  it('an unknown preset changes nothing', () => {
    expect(eqWithPreset(FLAT, 'Nope')).toBe(FLAT);
  });
});

describe('which player the equalizer shows', () => {
  const devices = [device('a', false, FLAT), device('b', true, FLAT), device('c', false)];

  it('shows the picked player while it has an EQ', () => {
    expect(eqPlayer(devices, 'a')?.id).toBe('a');
  });

  it('falls back to the playing player, then to the first with an EQ', () => {
    expect(eqPlayer(devices, null)?.id).toBe('b');
    expect(eqPlayer(devices, 'c')?.id).toBe('b');
    expect(eqPlayer([device('x', true), device('y', false, FLAT)], 'gone')?.id).toBe('y');
  });

  it('is nothing when no player has an EQ', () => {
    expect(eqPlayer([device('x', true)], null)).toBeUndefined();
  });
});

describe('gain labels', () => {
  it('shows a plus for boosts and no sign for zero', () => {
    expect(formatDb(3.5)).toBe('+3.5');
    expect(formatDb(0)).toBe('0');
    expect(formatDb(-12)).toBe('-12');
    expect(formatDb(1.04)).toBe('+1');
  });
});
