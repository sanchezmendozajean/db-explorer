import { randomUUID } from 'node:crypto';
import { stat } from 'node:fs/promises';
import type { BackupJobInfo } from '@shared/backup-job';
import { BackupError } from './db-backup';

type Listener = (info: BackupJobInfo) => void;

/** Lo que el llamador aporta de un respaldo: datos para mostrar y cómo ejecutarlo y cancelarlo. */
export interface BackupJobSpec {
  database: string;
  connectionName: string;
  environment: string;
  engine: string;
  path: string;
  local: boolean;
  /** Ejecuta el respaldo. Puede informar el tamaño o la ruta definitiva (la resuelve el servidor en SQL Server). */
  run: (jobId: string) => Promise<{ bytes?: number; path?: string }>;
  /** Cancela el respaldo en curso; sin valor, el respaldo no se puede cancelar. */
  cancel?: (jobId: string) => void;
}

interface Entry {
  info: BackupJobInfo;
  spec: BackupJobSpec;
  cancelRequested: boolean;
  timer?: NodeJS.Timeout;
}

/**
 * Respaldos en segundo plano. Cada uno vive aquí, en main, y no depende de ninguna ventana: la ventana
 * del respaldo solo lo observa (se suscribe a los cambios) y puede pedir cancelarlo.
 */
export class BackupJobs {
  private readonly entries = new Map<string, Entry>();
  private readonly listeners = new Set<Listener>();

  constructor(
    private readonly options: {
      /** Tamaño actual del archivo (para mostrar el avance); `undefined` si aún no existe. */
      sizeOf?: (path: string) => Promise<number | undefined>;
      now?: () => number;
      pollMs?: number;
    } = {},
  ) {}

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  get(id: string): BackupJobInfo | undefined {
    return this.entries.get(id)?.info;
  }

  /** Respaldos que siguen corriendo. */
  running(): BackupJobInfo[] {
    return [...this.entries.values()].filter((e) => e.info.state === 'running').map((e) => e.info);
  }

  /** Registra el respaldo y lo arranca sin esperarlo: el resultado llega por `subscribe`. */
  start(spec: BackupJobSpec): BackupJobInfo {
    const id = randomUUID();
    const info: BackupJobInfo = {
      id,
      database: spec.database,
      connectionName: spec.connectionName,
      environment: spec.environment,
      engine: spec.engine,
      path: spec.path,
      local: spec.local,
      cancellable: spec.cancel !== undefined,
      state: 'running',
      startedAt: (this.options.now ?? Date.now)(),
    };
    const entry: Entry = { info, spec, cancelRequested: false };
    this.entries.set(id, entry);
    if (spec.local) this.pollSize(entry);
    void this.execute(entry);
    return info;
  }

  /** Pide cancelar; devuelve false si no existe, ya terminó o no es cancelable. */
  cancel(id: string): boolean {
    const entry = this.entries.get(id);
    if (!entry || entry.info.state !== 'running' || !entry.spec.cancel) return false;
    entry.cancelRequested = true;
    entry.spec.cancel(id);
    return true;
  }

  /** Cancela todo lo que siga corriendo (al salir de la aplicación). */
  cancelAll(): void {
    for (const { id } of this.running()) this.cancel(id);
  }

  private async execute(entry: Entry): Promise<void> {
    const { info, spec } = entry;
    try {
      const result = await spec.run(info.id);
      this.finish(entry, {
        state: 'done',
        bytes: result.bytes ?? info.bytes,
        path: result.path ?? info.path,
      });
    } catch (err) {
      const cancelled = entry.cancelRequested || (err instanceof BackupError && err.cancelled);
      this.finish(
        entry,
        cancelled
          ? { state: 'cancelled', bytes: undefined }
          : { state: 'error', bytes: undefined, error: err instanceof Error ? err.message : String(err) },
      );
    }
  }

  private finish(entry: Entry, patch: Partial<BackupJobInfo>): void {
    clearInterval(entry.timer);
    const next: BackupJobInfo = { ...entry.info, ...patch, finishedAt: (this.options.now ?? Date.now)() };
    if (next.bytes === undefined) delete next.bytes;
    entry.info = next;
    this.emit(next);
  }

  private pollSize(entry: Entry): void {
    const sizeOf =
      this.options.sizeOf ??
      ((path: string) =>
        stat(path).then(
          (s) => s.size,
          () => undefined,
        ));
    let busy = false;
    entry.timer = setInterval(() => {
      if (busy) return;
      busy = true;
      void sizeOf(entry.info.path)
        .then((bytes) => {
          if (entry.info.state !== 'running' || bytes === undefined || bytes === entry.info.bytes) return;
          entry.info = { ...entry.info, bytes };
          this.emit(entry.info);
        })
        .finally(() => {
          busy = false;
        });
    }, this.options.pollMs ?? 1000);
    entry.timer.unref();
  }

  private emit(info: BackupJobInfo): void {
    for (const listener of this.listeners) listener(info);
  }
}
