import { useEqControl } from '../../hooks/useEqControl.ts';
import type { Device } from '../../types.ts';
import { EqBands } from './EqBands.tsx';
import { EqPreGain } from './EqPreGain.tsx';
import { EqTopRow } from './EqTopRow.tsx';

/** The on switch, preset, pre-gain and bands of one player's equalizer. */
export function EqControls({ device }: { device: Device }) {
  const { eq, drag, commit, cancel } = useEqControl(device);

  if (!eq) return null;
  return (
    <div className={eq.enabled ? 'eq' : 'eq eq-off'}>
      <EqTopRow eq={eq} onChange={commit} />
      <EqPreGain eq={eq} onDrag={drag} onCommit={commit} onCancel={cancel} />
      <EqBands eq={eq} onDrag={drag} onCommit={commit} onCancel={cancel} />
    </div>
  );
}
