import { Cast, Monitor, Smartphone, Speaker, Tv } from 'lucide-react';

import type { Device } from '../../types.ts';

/** What kind of player it is: Cast receiver, TV, network speaker, phone or computer. */
export function OutputIcon({ device }: { device: Device }) {
  if (device.castFrom) return <Cast aria-hidden="true" />;
  if (device.kind === 'tv') return <Tv aria-hidden="true" />;
  if (device.kind === 'speaker') return <Speaker aria-hidden="true" />;
  return device.kind === 'phone' ? <Smartphone aria-hidden="true" /> : <Monitor aria-hidden="true" />;
}
