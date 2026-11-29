import { useTranslation } from 'react-i18next';

/** Apps that cannot hand playback to or from the speakers, because the hub sees another music server account. */
export function SpeakerAccountWarning({ apps }: { apps: string[] }) {
  const { t } = useTranslation();

  if (!apps.length) return null;

  return (
    <p className="msg" role="alert">
      {t('speakers.otherAccount', { names: apps.join(', ') })}
    </p>
  );
}
