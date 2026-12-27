import { useTranslation } from 'react-i18next';
import { dismiss, useVoices, type VoiceJob } from '../speech/voices';

/** Shows on the stage that a voice is being downloaded, as the script waits for it. */
export function VoiceStatus() {
  const { i18n } = useTranslation();
  const jobs = useVoices((s) => s.jobs);
  if (!jobs.length) return null;
  return (
    <div className="voice-status" dir={i18n.dir()} role="status">
      {jobs.map((job) => (
        <Job key={job.language} job={job} />
      ))}
    </div>
  );
}

const megabytes = (bytes: number): number => Math.round(bytes / 1e6);

function Job({ job }: { job: VoiceJob }) {
  const { t } = useTranslation();
  if (job.kind === 'failed')
    return (
      <div className="job">
        <p>
          {job.why === 'download'
            ? t('The voice could not be downloaded. Check your internet connection.')
            : t('The voice does not work in this browser.')}
        </p>
        <div className="row">
          <button className="primary" onClick={job.again}>
            {t('Try again')}
          </button>
          <button className="secondary" onClick={() => dismiss(job.language)}>
            {t('Close')}
          </button>
        </div>
      </div>
    );
  if (job.kind === 'start')
    return (
      <div className="job starting">
        <strong>{t('Preparing the voice …')}</strong>
        <progress className="busy" aria-label={t('Preparing the voice …')} />
      </div>
    );
  const title = t(job.language === 'German' ? 'Downloading the German voice' : 'Downloading the English voice');
  return (
    <div className="job">
      <strong>{title}</strong>
      <progress className="busy" aria-label={title} value={job.loaded} max={job.total} />
      {/* Not read aloud with every step. */}
      <span className="amount" aria-hidden>
        {t('{{loaded}} of {{total}} MB', { loaded: megabytes(job.loaded), total: megabytes(job.total) })}
      </span>
      <p>{t('Please wait. The sprite speaks as soon as the voice is here. This is needed only once.')}</p>
      <button className="secondary" onClick={job.cancel}>
        {t('Cancel')}
      </button>
    </div>
  );
}
