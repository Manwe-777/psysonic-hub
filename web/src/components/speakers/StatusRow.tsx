import { useTranslation } from 'react-i18next';

import type { StatusLine } from '../../types.ts';
import { relativeTime } from '../../utils/relativeTime.ts';

/** One line of the speaker status: a coloured dot, what it is, how it is doing, and when that was checked. */
export function StatusRow({ label, line }: { label: string; line: StatusLine }) {
  const { t, i18n } = useTranslation();
  const when = line.ago === null ? '' : t(line.agoKey ?? '', { when: relativeTime(line.ago, i18n.language) });
  const details = [line.note, line.detail && t(line.detail, line.detailParams ?? {}), when].filter(Boolean);

  return (
    <div className={`status-row ${line.tone}`}>
      <span className={`dot ${line.tone}`} aria-hidden="true" />
      <span className="t">
        <span className="n">
          {label}:{' '}
          <span className="v">{t(line.text, { ...line.params, defaultValue: t('speakers.error.failed') })}</span>
        </span>
        {details.length > 0 && <span className="d">{details.join(' · ')}</span>}
      </span>
    </div>
  );
}
