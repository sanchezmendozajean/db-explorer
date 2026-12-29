/** Estado de un respaldo que corre en segundo plano (tiene su propia ventana). */
export type BackupJobState = 'running' | 'done' | 'error' | 'cancelled';

export interface BackupJobInfo {
  id: string;
  database: string;
  connectionName: string;
  /** Entorno de la conexión (`dev`, `prod`…): la ventana lo señala igual que los diálogos. */
  environment: string;
  engine: string;
  /** Archivo de salida; con SQL Server es una ruta del servidor. */
  path: string;
  /** El archivo está en este equipo (se puede mostrar en la carpeta); con SQL Server no. */
  local: boolean;
  /** Se puede cancelar (las herramientas auxiliares sí; el respaldo que hace SQL Server en su equipo no). */
  cancellable: boolean;
  state: BackupJobState;
  /** Milisegundos desde la época (reloj de pared de main). */
  startedAt: number;
  finishedAt?: number;
  /** Tamaño actual del archivo mientras corre y tamaño final al terminar. */
  bytes?: number;
  /** Mensaje de la herramienta o del servidor cuando `state` es `error`. */
  error?: string;
}
