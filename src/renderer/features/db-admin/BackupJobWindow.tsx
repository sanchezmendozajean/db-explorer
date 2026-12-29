import { useEffect, useState } from 'react';
import type { BackupJobInfo } from '@shared/backup-job';
import { Button } from '../../components/Button';
import { Codicon } from '../../components/Codicon';
import { es } from '../../i18n/es';

const t = es.dbAdmin.backup.job;

/** Ícono, título y nota de cada estado del respaldo. */
function summaryOf(job: BackupJobInfo): { icon: string; title: string; note: string; tone: string } {
  switch (job.state) {
    case 'running':
      return { icon: 'loading', title: t.runningTitle(job.database), note: t.runningNote, tone: 'info' };
    case 'done':
      return {
        icon: 'pass-filled',
        title: t.doneTitle,
        note: job.local ? t.doneNote : t.doneNoteServer,
        tone: 'success',
      };
    case 'cancelled':
      return { icon: 'circle-slash', title: t.cancelledTitle, note: t.cancelledNote, tone: 'warning' };
    case 'error':
      return {
        icon: 'error',
        title: t.errorTitle,
        note: job.local ? t.errorNote : t.errorNoteServer,
        tone: 'danger',
      };
  }
}

/**
 * Contenido de la ventana de un respaldo en segundo plano. El respaldo vive en main: esta ventana lo
 * observa, deja a la vista el resultado hasta que el usuario la cierre y permite cancelarlo.
 */
export function BackupJobWindow({ jobId }: { jobId: string }): React.JSX.Element {
  const [job, setJob] = useState<BackupJobInfo | null>(null);
  const [missing, setMissing] = useState(false);
  // Reloj para el tiempo transcurrido; solo corre mientras el respaldo está en marcha.
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    let alive = true;
    // Primero se suscribe y luego se pide el estado: un cambio entre ambos pasos no se pierde.
    const off = window.api.on('dbadmin:job-changed', (info) => {
      if (alive && info.id === jobId) setJob(info);
    });
    void window.api.dbadmin.jobGet({ jobId }).then((r) => {
      if (!alive) return;
      if (!r.ok) setMissing(true);
      // El evento puede haber llegado antes con datos más nuevos: no se pisan con la foto inicial.
      else setJob((current) => current ?? r.data);
    });
    return () => {
      alive = false;
      off();
    };
  }, [jobId]);

  const running = job?.state === 'running';
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [running]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && job && !running) window.close();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [job, running]);

  if (missing) {
    return (
      <main className="backup-job" data-testid="backup-job" data-state="missing">
        <p className="backup-job-note">{t.notFound}</p>
        <footer className="backup-job-footer">
          <Button variant="secondary" onClick={() => window.close()}>
            {t.close}
          </Button>
        </footer>
      </main>
    );
  }
  if (!job) return <main className="backup-job" />;

  const summary = summaryOf(job);
  const elapsed = (job.finishedAt ?? now) - job.startedAt;
  const environment = es.environments[job.environment as keyof typeof es.environments];
  const rows: [label: string, value: string, key: string][] = [
    [t.connection, environment ? `${job.connectionName} · ${environment}` : job.connectionName, 'connection'],
    [t.database, job.database, 'database'],
    [t.file, job.path, 'file'],
  ];
  if (job.bytes !== undefined) rows.push([t.size, t.bytes(job.bytes), 'size']);
  rows.push(
    [t.started, new Date(job.startedAt).toLocaleTimeString('es'), 'started'],
    [t.duration, t.elapsed(elapsed), 'duration'],
  );

  return (
    <main className="backup-job" data-testid="backup-job" data-state={job.state}>
      <header className={`backup-job-header is-${summary.tone}`}>
        <Codicon name={summary.icon} spin={running} className="backup-job-icon" />
        <h1 className="backup-job-title" data-testid="backup-job-title">
          {summary.title}
        </h1>
      </header>
      {running && <div className="backup-job-bar" role="progressbar" aria-label={summary.title} />}
      <p className="backup-job-note">{summary.note}</p>
      {job.state === 'error' && job.error && (
        <pre className="backup-job-error" data-testid="backup-job-error">
          {job.error}
        </pre>
      )}
      <dl className="backup-job-details">
        {rows.map(([label, value, key]) => (
          <div className="backup-job-row" key={key} data-testid={`backup-job-${key}`}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <footer className="backup-job-footer">
        {running && job.cancellable && (
          <Button
            variant="secondary"
            data-testid="backup-job-cancel"
            onClick={() => void window.api.dbadmin.jobCancel({ jobId })}
          >
            {t.cancel}
          </Button>
        )}
        {job.state === 'done' && job.local && (
          <Button
            variant="secondary"
            data-testid="backup-job-reveal"
            onClick={() => void window.api.dbadmin.jobReveal({ jobId })}
          >
            {t.reveal}
          </Button>
        )}
        {!running && (
          <Button data-testid="backup-job-close" onClick={() => window.close()}>
            {t.close}
          </Button>
        )}
      </footer>
    </main>
  );
}
