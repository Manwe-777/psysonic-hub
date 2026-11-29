import { useTranslation } from 'react-i18next';

import type { SpeakerLoginTest as Result } from '../../types.ts';
import { serverName } from '../../utils/serverName.ts';

interface Props {
  result: Result | null;
  testing: boolean;
  onTest: () => void;
}

/** Tries the music server login as typed, without saving it, and says how that went. */
export function SpeakerLoginTest({ result, testing, onTest }: Props) {
  const { t } = useTranslation();
  const server = result && 'ok' in result ? serverName(result.name, result.version) : '';

  return (
    <div className="login-test">
      <button type="button" className="btn ghost small" disabled={testing} onClick={onTest}>
        {testing ? t('speakers.checking') : t('speakers.test')}
      </button>
      <span className="login-test-result" role="status">
        {result && 'ok' in result && (
          <span className="ok">{server ? t('speakers.test.ok', { server }) : t('speakers.test.okPlain')}</span>
        )}
        {result && 'failed' in result && (
          <span className="bad">
            {t(`speakers.error.${result.failed}`, { defaultValue: t('speakers.error.failed') })}
          </span>
        )}
      </span>
    </div>
  );
}
