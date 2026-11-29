import { useTranslation } from 'react-i18next';

import type { SpeakerStatus as Status } from '../../types.ts';
import { searchStatusLine } from '../../utils/searchStatusLine.ts';
import { serverStatusLine } from '../../utils/serverStatusLine.ts';
import { HostStatusList } from './HostStatusList.tsx';
import { SpeakerList } from './SpeakerList.tsx';
import { StatusRow } from './StatusRow.tsx';

interface Props {
  status: Status;
  checking: boolean;
  onCheck: () => Promise<void>;
}

/** Whether the music server login works, how the search for speakers is going, and the speakers found. */
export function SpeakerStatus({ status, checking, onCheck }: Props) {
  const { t } = useTranslation();
  const { connection, speakers, user } = status;

  return (
    <section className="speaker-status" aria-label={t('speakers.status')}>
      <div className="speaker-status-head">
        <h3>{t('speakers.status')}</h3>
        <button type="button" className="btn ghost small" disabled={checking} onClick={() => void onCheck()}>
          {checking ? t('speakers.checking') : t('speakers.check')}
        </button>
      </div>
      <StatusRow label={t('speakers.server')} line={serverStatusLine(connection.server, user)} />
      <StatusRow
        label={t('speakers.speakers')}
        line={searchStatusLine(connection.search, speakers.length, speakers.filter((s) => s.online).length)}
      />
      <SpeakerList speakers={speakers} />
      <HostStatusList hosts={connection.hosts} />
    </section>
  );
}
