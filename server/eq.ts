// Players' equalizers: what a player reports is checked here, and the hub remembers each player's
// last EQ (persisted when a data dir is set), so a player that restarts with its default gets its
// own EQ back on connect.
import fs from 'node:fs';
import path from 'node:path';

import type { PlayerEq } from '../shared/protocol.ts';

export const EQ_BANDS = 10;
const MAX_REMEMBERED = 64;

const clamp = (v: unknown, lo: number, hi: number) =>
  typeof v === 'number' && Number.isFinite(v) ? Math.round(Math.min(hi, Math.max(lo, v)) * 10) / 10 : null;

/** A player's reported EQ, reduced to known fields within their ranges; null when it is not one. */
export function cleanEq(raw: unknown): PlayerEq | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const e = raw as Record<string, unknown>;
  if (typeof e.enabled !== 'boolean' || !Array.isArray(e.gains) || e.gains.length !== EQ_BANDS) return null;
  const gains = e.gains.map((g) => clamp(g, -12, 12));
  if (gains.some((g) => g === null)) return null;
  const preGain = clamp(e.preGain, -30, 6) ?? 0;
  const preset = typeof e.preset === 'string' && e.preset.trim() ? e.preset.trim().slice(0, 40) : null;
  return { enabled: e.enabled, preGain, gains: gains as number[], preset };
}

export const sameEq = (a: PlayerEq, b: PlayerEq) => JSON.stringify(a) === JSON.stringify(b);

/** The last EQ of each player, by device id (the most recently changed are kept). */
export function createEqMemory(dataDir: string) {
  const file = dataDir ? path.join(dataDir, 'eq.json') : '';
  const known = new Map<string, PlayerEq>();
  if (file) {
    try {
      const raw = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, unknown>;
      for (const [id, v] of Object.entries(raw)) {
        const eq = cleanEq(v);
        if (eq && /^[\w-]{4,64}$/.test(id)) known.set(id, eq);
      }
    } catch { /* first run */ }
  }

  let timer: NodeJS.Timeout | undefined;
  const save = () => {
    if (!file) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      try {
        fs.mkdirSync(dataDir, { recursive: true });
        const tmp = `${file}.tmp`;
        fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(known)));
        fs.renameSync(tmp, file);
      } catch (e) { console.error('could not save the equalizers:', (e as Error).message); }
    }, 500);
  };

  return {
    get: (id: string) => known.get(id) ?? null,
    set(id: string, eq: PlayerEq) {
      const old = known.get(id);
      if (old && sameEq(old, eq)) return;
      known.delete(id); // re-inserted last: the oldest go first when there are too many
      known.set(id, eq);
      while (known.size > MAX_REMEMBERED) known.delete(known.keys().next().value!);
      save();
    },
  };
}
