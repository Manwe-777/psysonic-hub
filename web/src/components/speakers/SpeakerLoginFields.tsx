import { useTranslation } from 'react-i18next';

import type { SpeakerForm } from '../../types.ts';
import { TextField } from '../common/TextField.tsx';

interface Props {
  form: SpeakerForm;
  hasPassword: boolean;
  onChange: (patch: Partial<SpeakerForm>) => void;
}

/** The music server address and account the hub signs in with to play on speakers. */
export function SpeakerLoginFields({ form, hasPassword, onChange }: Props) {
  const { t } = useTranslation();

  return (
    <div className="speaker-fields">
      <TextField
        id="speakerUrl"
        label={t('speakers.url')}
        value={form.url}
        placeholder="http://192.168.1.10:4533"
        url
        onChange={(url) => onChange({ url })}
      />
      <TextField
        id="speakerUser"
        label={t('speakers.user')}
        value={form.user}
        autoComplete="username"
        onChange={(user) => onChange({ user })}
      />
      <TextField
        id="speakerPassword"
        label={t('speakers.password')}
        type="password"
        value={form.password}
        placeholder={hasPassword ? t('speakers.passwordSaved') : ''}
        autoComplete="new-password"
        onChange={(password) => onChange({ password })}
      />
    </div>
  );
}
