import { describe, expect, it, vi } from 'vitest';
import type { BackupJobInfo } from '@shared/backup-job';
import { BackupJobs } from '../../src/main/services/backup-jobs';
import { BackupError } from '../../src/main/services/db-backup';

const base = {
  database: 'tw-db-security',
  connectionName: 'SGA Test',
  environment: 'dev',
  engine: 'mariadb',
  path: 'C:\\respaldos\\tw.sql',
  local: true,
};

/** Promesa que se resuelve o rechaza a voluntad, para controlar cuándo termina el respaldo. */
function deferred<T>(): { promise: Promise<T>; resolve: (v: T) => void; reject: (e: unknown) => void } {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function collect(jobs: BackupJobs): BackupJobInfo[] {
  const seen: BackupJobInfo[] = [];
  jobs.subscribe((info) => seen.push(info));
  return seen;
}

describe('BackupJobs', () => {
  it('arranca sin esperar y deja el resultado final en "done" con el tamaño', async () => {
    const jobs = new BackupJobs();
    const seen = collect(jobs);
    const run = deferred<{ bytes: number }>();
    const info = jobs.start({ ...base, run: () => run.promise });
    expect(info.state).toBe('running');
    expect(jobs.get(info.id)?.state).toBe('running');
    expect(jobs.running()).toHaveLength(1);

    run.resolve({ bytes: 1_659_030 });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ id: info.id, state: 'done', bytes: 1_659_030 });
    expect(seen[0]?.finishedAt).toBeDefined();
    expect(jobs.running()).toHaveLength(0);
  });

  it('un error deja el mensaje y no un tamaño parcial', async () => {
    const jobs = new BackupJobs();
    const seen = collect(jobs);
    jobs.start({ ...base, run: () => Promise.reject(new BackupError('mysqldump: Got error: 2013')) });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ state: 'error', error: 'mysqldump: Got error: 2013' });
    expect(seen[0]).not.toHaveProperty('bytes');
  });

  it('cancelar llama a la herramienta y termina en "cancelled"', async () => {
    const jobs = new BackupJobs();
    const seen = collect(jobs);
    const run = deferred<{ bytes: number }>();
    const cancel = vi.fn();
    const info = jobs.start({ ...base, run: () => run.promise, cancel });
    expect(info.cancellable).toBe(true);

    expect(jobs.cancel(info.id)).toBe(true);
    expect(cancel).toHaveBeenCalledWith(info.id);
    run.reject(new BackupError('Operación cancelada', true));
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]?.state).toBe('cancelled');
  });

  it('un respaldo sin cancelación no se puede cancelar', () => {
    const jobs = new BackupJobs();
    const info = jobs.start({ ...base, local: false, run: () => new Promise(() => undefined) });
    expect(info.cancellable).toBe(false);
    expect(jobs.cancel(info.id)).toBe(false);
    expect(jobs.cancel('no-existe')).toBe(false);
  });

  it('con SQL Server, la ruta definitiva la fija el servidor', async () => {
    const jobs = new BackupJobs();
    const seen = collect(jobs);
    jobs.start({
      ...base,
      engine: 'sqlserver',
      local: false,
      run: () => Promise.resolve({ path: 'D:\\MSSQL\\Backup\\tw.bak' }),
    });
    await vi.waitFor(() => expect(seen).toHaveLength(1));
    expect(seen[0]).toMatchObject({ state: 'done', path: 'D:\\MSSQL\\Backup\\tw.bak' });
  });

  it('mientras corre informa el tamaño del archivo y al terminar deja de consultarlo', async () => {
    vi.useFakeTimers();
    try {
      const sizes = [undefined, 1000, 1000, 5000];
      const sizeOf = vi.fn(() => Promise.resolve(sizes.shift()));
      const jobs = new BackupJobs({ sizeOf, pollMs: 1000 });
      const seen = collect(jobs);
      const run = deferred<{ bytes: number }>();
      jobs.start({ ...base, run: () => run.promise });

      await vi.advanceTimersByTimeAsync(3000);
      expect(seen.map((i) => i.bytes)).toEqual([1000]); // el tamaño repetido no vuelve a avisar

      run.resolve({ bytes: 9000 });
      await vi.advanceTimersByTimeAsync(0);
      expect(seen.at(-1)).toMatchObject({ state: 'done', bytes: 9000 });
      const calls = sizeOf.mock.calls.length;
      await vi.advanceTimersByTimeAsync(5000);
      expect(sizeOf.mock.calls.length).toBe(calls);
    } finally {
      vi.useRealTimers();
    }
  });

  it('cancelAll cancela todo lo que sigue corriendo', () => {
    const jobs = new BackupJobs();
    const cancel = vi.fn();
    jobs.start({ ...base, run: () => new Promise(() => undefined), cancel });
    jobs.start({ ...base, run: () => new Promise(() => undefined), cancel });
    jobs.cancelAll();
    expect(cancel).toHaveBeenCalledTimes(2);
  });
});
