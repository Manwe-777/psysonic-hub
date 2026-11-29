import { type FormEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { useSpeakerLoginTest } from '../../hooks/useSpeakerLoginTest.ts';
import type { SpeakerForm, SpeakerStatus } from '../../types.ts';
import { speakerForm } from '../../utils/speakerForm.ts';
import { SpeakerAdvancedFields } from './SpeakerAdvancedFields.tsx';
import { SpeakerLoginFields } from './SpeakerLoginFields.tsx';
import { SpeakerLoginTest } from './SpeakerLoginTest.tsx';

interface Props {
  status: SpeakerStatus | null;
  busy: boolean;
  saved: boolean;
  error: string;
  onSave: (form: SpeakerForm) => Promise<void>;
}

/** Switching speakers on and the login they play with. Saving checks the login with the music server first. */
export function SpeakerSettingsForm({ status, busy, saved, error, onSave }: Props) {
  const { t } = useTranslation();
  const [form, setForm] = useState(() => speakerForm(status));
  const [edited, setEdited] = useState(false);
  const login = useSpeakerLoginTest();

  const change = (patch: Partial<SpeakerForm>) => {
    setForm((f) => ({ ...f, ...patch }));
    setEdited(true);
    if ('url' in patch || 'user' in patch || 'password' in patch) login.clear();
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    await onSave(form);
  };

  return (
    <form className="speaker-form" onSubmit={(e) => void submit(e)} autoComplete="off">
      <label className="sync-row">
        <span className="t">
          <span className="n">{t('speakers.enabled')}</span>
        </span>
        <input
          type="checkbox"
          className="switch"
          checked={form.enabled}
          onChange={(e) => change({ enabled: e.target.checked })}
        />
      </label>
      <SpeakerLoginFields form={form} hasPassword={status?.hasPassword ?? false} onChange={change} />
      <SpeakerLoginTest result={login.result} testing={login.testing} onTest={() => void login.test(form)} />
      <SpeakerAdvancedFields form={form} onChange={change} />
      <div className="msg" role="alert">
        {error && t(`speakers.error.${error}`, { defaultValue: t('speakers.error.failed') })}
      </div>
      {saved && !edited && !error && <div className="sub">{t('speakers.saved')}</div>}
      <button className="btn gap-top" type="submit" disabled={busy}>
        {busy ? t('speakers.checking') : t('speakers.save')}
      </button>
    </form>
  );
}
