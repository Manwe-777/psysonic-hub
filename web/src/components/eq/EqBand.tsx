import { useTranslation } from 'react-i18next';

import { EQ_GAIN_MAX, EQ_STEP } from '../../constants.ts';
import { formatDb } from '../../utils/formatDb.ts';
import { RangeSlider } from '../common/RangeSlider.tsx';

interface Props {
  label: string;
  gain: number;
  onDrag: (gain: number) => void;
  onCommit: (gain: number) => void;
  onCancel: () => void;
}

/** One band: a vertical slider with its gain above and its frequency below. */
export function EqBand({ label, gain, onDrag, onCommit, onCancel }: Props) {
  const { t } = useTranslation();

  return (
    <div className="eq-band">
      <span className="eq-db">{formatDb(gain)}</span>
      <RangeSlider
        className="vertical"
        value={gain}
        min={-EQ_GAIN_MAX}
        max={EQ_GAIN_MAX}
        step={EQ_STEP}
        label={t('eq.band', { freq: label })}
        onInput={onDrag}
        onCommit={onCommit}
        onCancel={onCancel}
      />
      <span className="sub">{label}</span>
    </div>
  );
}
