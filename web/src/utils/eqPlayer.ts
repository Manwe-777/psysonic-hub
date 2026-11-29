import type { Device } from '../types.ts';

/** The player whose equalizer is shown: the one picked, else the playing one, else the first with an EQ. */
export function eqPlayer(devices: Device[], picked: string | null): Device | undefined {
  const withEq = devices.filter((d) => d.eq);
  return withEq.find((d) => d.id === picked) ?? withEq.find((d) => d.active) ?? withEq[0];
}
