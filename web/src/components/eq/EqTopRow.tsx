import { useTranslation } from 'react-i18next';

import { EQ_PRESETS } from '../../constants.ts';
import type { PlayerEq } from '../../types.ts';
import { eqWithPreset } from '../../utils/eqWithPreset.ts';

interface Props {
  eq: PlayerEq;
  onChange: (eq: PlayerEq) => void;
}

/** The on switch and the preset choice ("Custom" once a band was moved). */
export function EqTopRow({ eq, onChange }: Props) {
  const { t } = useTranslation();
  const own = eq.preset && !EQ_PRESETS.some((p) => p.name === eq.preset) ? eq.preset : null;

  return (
    <div className="eq-top">
      <label className="eq-on">
        <input
          type="checkbox"
          className="switch"
          checked={eq.enabled}
          onChange={(e) => onChange({ ...eq, enabled: e.target.checked })}
        />
        {t('eq.on')}
      </label>
      <select
        aria-label={t('eq.preset')}
        value={eq.preset ?? ''}
        onChange={(e) => onChange(eqWithPreset(eq, e.target.value))}
      >
        {eq.preset === null && <option value="">{t('eq.custom')}</option>}
        {own && <option value={own}>{own}</option>}
        {EQ_PRESETS.map((p) => (
          <option key={p.name} value={p.name}>
            {p.name}
          </option>
        ))}
      </select>
    </div>
  );
}
