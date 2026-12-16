import { useTranslation } from 'react-i18next';

import type { Device } from '../../types.ts';

interface Props {
  devices: Device[];
  current: Device;
  onPick: (id: string) => void;
}

/** Which player's equalizer is shown: a choice when several have one, otherwise its name. */
export function EqPlayerPicker({ devices, current, onPick }: Props) {
  const { t } = useTranslation();
  const withEq = devices.filter((d) => d.eq);

  if (withEq.length < 2) return <div className="sub eq-player">{t('eq.of', { name: current.name })}</div>;
  return (
    <label className="eq-player">
      <span className="sub">{t('eq.player')}</span>
      <select value={current.id} onChange={(e) => onPick(e.target.value)}>
        {withEq.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
    </label>
  );
}
