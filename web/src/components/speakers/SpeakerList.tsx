import { Speaker } from 'lucide-react';
import { useTranslation } from 'react-i18next';

import type { SpeakerInfo } from '../../types.ts';

/** The speakers the hub found; each one is also a player under "Play on". */
export function SpeakerList({ speakers, onSearch }: { speakers: SpeakerInfo[]; onSearch: () => Promise<void> }) {
  const { t } = useTranslation();

  return (
    <div className="speaker-list">
      <h3>{t('speakers.found')}</h3>
      {speakers.length === 0 && <p className="sub">{t('speakers.none')}</p>}
      {speakers.map((s) => (
        <div key={s.id} className="speaker-row">
          <Speaker aria-hidden="true" />
          <span className="t">
            <span className="n">
              {s.name} <span className="label">({s.label})</span>
            </span>
            <span className="d">{[s.model, s.address].filter(Boolean).join(' · ')}</span>
          </span>
          {s.playing && <span className="chip">{t('speakers.playing')}</span>}
        </div>
      ))}
      <button type="button" className="btn ghost gap-top" onClick={() => void onSearch()}>
        {t('speakers.search')}
      </button>
    </div>
  );
}
