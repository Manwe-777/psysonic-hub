import { useTranslation } from 'react-i18next';

import { useHubStore } from '../../store/useHubStore.ts';

/** Why the last handoff did not happen (the hub refused it), for a few seconds. */
export function TransferFailed() {
  const { t } = useTranslation();
  const failed = useHubStore((s) => s.transferFailed);
  const name = useHubStore((s) => s.devices.find((d) => d.id === failed?.to)?.name ?? '');

  if (!failed) return null;

  return (
    <div className="msg" role="alert">
      {t(`devices.failed.${failed.reason}`, { name, defaultValue: t('devices.failed', { name }) })}
    </div>
  );
}
