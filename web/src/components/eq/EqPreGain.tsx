import { useTranslation } from 'react-i18next';

import { EQ_PRE_GAIN_MAX, EQ_PRE_GAIN_MIN, EQ_STEP } from '../../constants.ts';
import type { PlayerEq } from '../../types.ts';
import { formatDb } from '../../utils/formatDb.ts';
import { RangeSlider } from '../common/RangeSlider.tsx';

interface Props {
  eq: PlayerEq;
  onDrag: (eq: PlayerEq) => void;
  onCommit: (eq: PlayerEq) => void;
  onCancel: () => void;
}

/** The gain before the bands (lower it when boosting bands, so loud parts don't clip). */
export function EqPreGain({ eq, onDrag, onCommit, onCancel }: Props) {
  const { t } = useTranslation();

  return (
    <div className="eq-pre">
      <span className="sub">{t('eq.preGain')}</span>
      <RangeSlider
        value={eq.preGain}
        min={EQ_PRE_GAIN_MIN}
        max={EQ_PRE_GAIN_MAX}
        step={EQ_STEP}
        label={t('eq.preGain')}
        onInput={(preGain) => onDrag({ ...eq, preGain })}
        onCommit={(preGain) => onCommit({ ...eq, preGain })}
        onCancel={onCancel}
      />
      <span className="eq-db">{formatDb(eq.preGain)}</span>
    </div>
  );
}
