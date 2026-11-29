import { useTranslation } from 'react-i18next';

import { STORAGE } from '../../constants.ts';
import { useSpeakerSettings } from '../../hooks/useSpeakerSettings.ts';
import { useStoredToggle } from '../../hooks/useStoredToggle.ts';
import { SpeakerAccountWarning } from './SpeakerAccountWarning.tsx';
import { SpeakerSettingsForm } from './SpeakerSettingsForm.tsx';
import { SpeakerStatus } from './SpeakerStatus.tsx';

/**
 * Network speakers (WiiM, UPnP/DLNA): how the connections are doing and the speakers found (once switched
 * on), then the music server login the hub plays with.
 */
export function SpeakersCard() {
  const { t } = useTranslation();
  const [open, setOpen] = useStoredToggle(STORAGE.speakersOpen, false);
  const { status, error, busy, saved, version, checking, save, check } = useSpeakerSettings(open);

  return (
    <details id="speakersCard" className="card" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('speakers.title')}</summary>
      <p className="sub speakers-intro">{t('speakers.intro')}</p>
      {status?.enabled && <SpeakerStatus status={status} checking={checking} onCheck={check} />}
      {status?.enabled && <SpeakerAccountWarning apps={status.otherAccount} />}
      <SpeakerSettingsForm key={version} status={status} busy={busy} saved={saved} error={error} onSave={save} />
    </details>
  );
}
