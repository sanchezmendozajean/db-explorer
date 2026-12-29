import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@vscode/codicons/dist/codicon.css';
import '@fontsource/cascadia-code/latin-400.css';
import './theme/base.css';
import './theme/components.css';
import { BackupJobWindow } from './features/db-admin/BackupJobWindow';
import { useUiStore } from './stores/ui-store';

/** Arranque de la ventana de un respaldo en segundo plano (ver `main.tsx`). */
async function bootstrap(): Promise<void> {
  const media = window.matchMedia('(prefers-color-scheme: dark)');
  useUiStore.getState().setSystemDark(media.matches);
  media.addEventListener('change', (e) => useUiStore.getState().setSystemDark(e.matches));
  const response = await window.api.app.getUiState({});
  if (response.ok) useUiStore.getState().hydrate(response.data);
  document.documentElement.dataset['theme'] = useUiStore.getState().effectiveTheme;

  const jobId = new URLSearchParams(window.location.search).get('job') ?? '';
  const container = document.getElementById('root');
  if (!container) throw new Error('No se encontró el elemento raíz');
  createRoot(container).render(
    <StrictMode>
      <BackupJobWindow jobId={jobId} />
    </StrictMode>,
  );
}

void bootstrap();
