import { useState } from 'react';
import { useTranslation } from 'react-i18next';

import { STORAGE } from '../../constants.ts';
import { useStoredToggle } from '../../hooks/useStoredToggle.ts';
import { useHubStore } from '../../store/useHubStore.ts';
import { eqPlayer } from '../../utils/eqPlayer.ts';
import { EqControls } from './EqControls.tsx';
import { EqPlayerPicker } from './EqPlayerPicker.tsx';

/** The equalizer of a player that lets the hub control it (shown only when one does). */
export function EqCard() {
  const { t } = useTranslation();
  const devices = useHubStore((s) => s.devices);
  const [picked, setPicked] = useState<string | null>(null);
  const [open, setOpen] = useStoredToggle(STORAGE.eqOpen, false);
  const device = eqPlayer(devices, picked);

  if (!device) return null;
  return (
    <details id="eqCard" className="card" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('eq.title')}</summary>
      <EqPlayerPicker devices={devices} current={device} onPick={setPicked} />
      <EqControls key={device.id} device={device} />
    </details>
  );
}
