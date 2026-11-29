import { Speaker } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { SpeakerInfo } from '../../types.ts';

/** The speakers the hub found; each one is also a player under "Play on". */
export function SpeakerList({ speakers }: { speakers: SpeakerInfo[] }) {
  const { t } = useTranslation();

  if (!speakers.length) return <p className="sub speaker-none">{t('speakers.none')}</p>;

  return (
    <div className="speaker-list">
      {speakers.map((s) => (
        <div key={s.id} className={s.online ? 'speaker-row' : 'speaker-row offline'}>
          <Speaker aria-hidden="true" />
          <span className="t">
            <span className="n">
              {s.name} <span className="label">({s.label})</span>
            </span>
            <span className="d">{[s.model, s.address].filter(Boolean).join(' · ')}</span>
          </span>
          {!s.online && <span className="chip bad">{t('speakers.offline')}</span>}
          {s.online && s.playing && <span className="chip">{t('speakers.playing')}</span>}
        </div>
      ))}
    </div>
  );
}
