import { EQ_BANDS } from '../../constants.ts';
import type { PlayerEq } from '../../types.ts';
import { eqWithBand } from '../../utils/eqWithBand.ts';
import { EqBand } from './EqBand.tsx';

interface Props {
  eq: PlayerEq;
  onDrag: (eq: PlayerEq) => void;
  onCommit: (eq: PlayerEq) => void;
  onCancel: () => void;
}

/** The ten band sliders, low to high. */
export function EqBands({ eq, onDrag, onCommit, onCancel }: Props) {
  return (
    <div className="eq-bands">
      {EQ_BANDS.map((label, i) => (
        <EqBand
          key={label}
          label={label}
          gain={eq.gains[i] ?? 0}
          onDrag={(gain) => onDrag(eqWithBand(eq, i, gain))}
          onCommit={(gain) => onCommit(eqWithBand(eq, i, gain))}
          onCancel={onCancel}
        />
      ))}
    </div>
  );
}
