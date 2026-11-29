import { useTranslation } from 'react-i18next';

import { STORAGE } from '../../constants.ts';
import { useSpeakerSettings } from '../../hooks/useSpeakerSettings.ts';
import { useStoredToggle } from '../../hooks/useStoredToggle.ts';
import { SpeakerAccountWarning } from './SpeakerAccountWarning.tsx';
import { SpeakerList } from './SpeakerList.tsx';
import { SpeakerSettingsForm } from './SpeakerSettingsForm.tsx';

/** Network speakers (WiiM, UPnP/DLNA): the music server login the hub plays with, and the speakers it found. */
export function SpeakersCard() {
  const { t } = useTranslation();
  const [open, setOpen] = useStoredToggle(STORAGE.speakersOpen, false);
  const { status, error, busy, saved, version, save, search } = useSpeakerSettings(open);

  return (
    <details id="speakersCard" className="card" open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>{t('speakers.title')}</summary>
      <p className="sub speakers-intro">{t('speakers.intro')}</p>
      <SpeakerSettingsForm key={version} status={status} busy={busy} saved={saved} error={error} onSave={save} />
      {status?.enabled && <SpeakerAccountWarning apps={status.otherAccount} />}
      {status?.enabled && <SpeakerList speakers={status.speakers} onSearch={search} />}
    </details>
  );
}
