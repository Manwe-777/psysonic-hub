import { useTranslation } from 'react-i18next';

import type { SpeakerConnection } from '../../types.ts';
import { hostTone } from '../../utils/hostTone.ts';

/** What answered at each address entered under Advanced. */
export function HostStatusList({ hosts }: { hosts: SpeakerConnection['hosts'] }) {
  const { t } = useTranslation();

  if (!hosts.length) return null;

  return (
    <div className="status-hosts">
      <div className="sub">{t('speakers.hostsEntered')}</div>
      {hosts.map((h) => (
        <div key={h.address} className="status-host">
          <span className={`dot ${hostTone(h.state)}`} aria-hidden="true" />
          <code>{h.address}</code>
          <span className="d">{t(`speakers.host.${h.state}`, { name: h.speaker })}</span>
        </div>
      ))}
    </div>
  );
}
