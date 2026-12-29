import { BrowserWindow, dialog } from 'electron';
import { join } from 'node:path';
import icon from '../../../resources/icon.ico?asset';
import { devServerUrl, devToolsEnabled, rendererIndexPath } from '../security';
import type { BackupJobs } from '../services/backup-jobs';

/** Colores de fondo iniciales (`bg.editor`) para evitar destellos al abrir. */
const BACKGROUND = { dark: '#1F1F1F', light: '#FFFFFF' } as const;

/**
 * Ventana propia de un respaldo en segundo plano: muestra el avance y, al terminar, el resultado, y
 * se queda abierta hasta que el usuario la cierre. Carga el mismo renderer con `?view=backup-job`.
 */
export function createBackupWindow(options: {
  jobId: string;
  dark: boolean;
  jobs: BackupJobs;
}): BrowserWindow {
  const { jobId, jobs } = options;
  const win = new BrowserWindow({
    width: 620,
    height: 440,
    minWidth: 460,
    minHeight: 360,
    show: false,
    autoHideMenuBar: true,
    title: 'Respaldo — DB Explorer',
    icon,
    backgroundColor: options.dark ? BACKGROUND.dark : BACKGROUND.light,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: devToolsEnabled,
      spellcheck: false,
    },
  });
  win.removeMenu();
  win.once('ready-to-show', () => win.show());

  // Al terminar con la ventana en segundo plano, el botón de la barra de tareas parpadea hasta que se mira.
  const unsubscribe = jobs.subscribe((info) => {
    if (info.id !== jobId || win.isDestroyed()) return;
    win.setTitle(`${info.state === 'running' ? 'Respaldo' : 'Respaldo terminado'} — ${info.database}`);
    if (info.state !== 'running' && !win.isFocused()) win.flashFrame(true);
  });
  win.on('focus', () => win.flashFrame(false));

  // Cerrar la ventana con el respaldo en marcha no lo deja huérfano sin que el usuario lo sepa.
  let confirmed = false;
  win.on('close', (event) => {
    const job = jobs.get(jobId);
    // Sin cancelación posible (SQL Server lo hace en su equipo) cerrar solo oculta el seguimiento.
    if (confirmed || job?.state !== 'running' || !job.cancellable) return;
    event.preventDefault();
    void dialog
      .showMessageBox(win, {
        type: 'question',
        title: 'Respaldo en curso',
        message: 'El respaldo sigue en curso.',
        detail: 'Si cierras esta ventana, el respaldo se cancela y el archivo parcial se elimina.',
        buttons: ['Seguir respaldando', 'Cancelar el respaldo y cerrar'],
        defaultId: 0,
        cancelId: 0,
        noLink: true,
      })
      .then(({ response }) => {
        if (response !== 1 || win.isDestroyed()) return;
        confirmed = true;
        jobs.cancel(jobId);
        win.close();
      });
  });
  win.on('closed', unsubscribe);

  const query = { view: 'backup-job', job: jobId };
  if (devServerUrl) void win.loadURL(`${devServerUrl}?${new URLSearchParams(query).toString()}`);
  else void win.loadFile(rendererIndexPath, { query });

  return win;
}
