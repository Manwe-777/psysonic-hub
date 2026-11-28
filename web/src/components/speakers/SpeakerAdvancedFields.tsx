import { useTranslation } from 'react-i18next';

import type { SpeakerForm } from '../../types.ts';
import { TextField } from '../common/TextField.tsx';

interface Props {
  form: SpeakerForm;
  onChange: (patch: Partial<SpeakerForm>) => void;
}

/** Only needed for some setups: other addresses for the server and the hub, and speakers to look for directly. */
export function SpeakerAdvancedFields({ form, onChange }: Props) {
  const { t } = useTranslation();

  return (
    <details className="speaker-advanced">
      <summary>{t('speakers.advanced')}</summary>
      <TextField
        id="speakerAppUrl"
        label={t('speakers.appUrl')}
        value={form.appUrl}
        hint={t('speakers.appUrlHint')}
        url
        onChange={(appUrl) => onChange({ appUrl })}
      />
      <TextField
        id="speakerHubUrl"
        label={t('speakers.hubUrl')}
        value={form.hubUrl}
        placeholder="http://192.168.1.5:5533"
        hint={t('speakers.hubUrlHint')}
        url
        onChange={(hubUrl) => onChange({ hubUrl })}
      />
      <div className="text-field">
        <label className="field" htmlFor="speakerHosts">
          {t('speakers.hosts')}
        </label>
        <textarea
          id="speakerHosts"
          rows={3}
          value={form.hosts}
          placeholder="192.168.1.20"
          spellCheck={false}
          aria-describedby="speakerHosts-hint"
          onChange={(e) => onChange({ hosts: e.target.value })}
        />
        <div id="speakerHosts-hint" className="hint">
          {t('speakers.hostsHint')}
        </div>
      </div>
    </details>
  );
}
