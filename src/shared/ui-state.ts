import { z } from 'zod';

/**
 * Estado global de la interfaz, persistido en `userData/ui-state.json`
 * (tamaños de paneles, tema, vista activa de la barra lateral).
 * Cada campo tiene valor por defecto y `catch`, así un archivo parcialmente
 * dañado no hace perder el resto de la configuración.
 */

export const ThemePreferenceSchema = z.enum(['dark', 'light', 'system']);
export type ThemePreference = z.infer<typeof ThemePreferenceSchema>;

export const SideBarViewSchema = z.enum(['connections', 'files', 'history']);
export type SideBarView = z.infer<typeof SideBarViewSchema>;

/** Mapa id de panel → porcentaje (0..100), formato de `react-resizable-panels`. */
export const PanelLayoutSchema = z.record(z.string().max(50), z.number().min(0).max(100));
export type PanelLayout = z.infer<typeof PanelLayoutSchema>;

/** Posiciones movidas a mano en el diagrama ER: clave de esquema → tabla → [x, y] (specs/13 §5). */
export const DiagramPositionsSchema = z.record(
  z.string().max(1200),
  z.record(z.string().max(300), z.tuple([z.number().finite(), z.number().finite()])),
);
export type DiagramPositions = z.infer<typeof DiagramPositionsSchema>;

/** Cuántos diagramas con posiciones guardadas se recuerdan (los más antiguos se descartan). */
export const MAX_DIAGRAMS_REMEMBERED = 50;

export const UiStateSchema = z.object({
  version: z.literal(1).catch(1),
  theme: ThemePreferenceSchema.catch('system'),
  sideBar: z
    .object({
      visible: z.boolean().catch(true),
      view: SideBarViewSchema.catch('connections'),
    })
    .catch({ visible: true, view: 'connections' }),
  panel: z
    .object({
      visible: z.boolean().catch(true),
      maximized: z.boolean().catch(false),
    })
    .catch({ visible: true, maximized: false }),
  layout: z
    .object({
      /** Ya no se usa: el ancho de la barra lateral vive en settings.json (`workbench.sideBar.width`). */
      main: PanelLayoutSchema.nullable().catch(null),
      /** Editor / panel de resultados. */
      editor: PanelLayoutSchema.nullable().catch(null),
    })
    .catch({ main: null, editor: null }),
  /** Anchos (px) de las columnas de la pestaña Plan, por columna: se recuerdan entre planes y al reiniciar. */
  planColumns: z.record(z.string().max(30), z.number().min(20).max(2000)).catch({}),
  diagramPositions: DiagramPositionsSchema.catch({}),
  /** Última carpeta donde se guardó una exportación; la maneja main (el renderer no la modifica). */
  lastExportDir: z.string().max(1000).nullable().catch(null),
});

export type UiState = z.infer<typeof UiStateSchema>;

export const DEFAULT_UI_STATE: UiState = {
  version: 1,
  theme: 'system',
  sideBar: { visible: true, view: 'connections' },
  panel: { visible: true, maximized: false },
  layout: { main: null, editor: null },
  planColumns: {},
  diagramPositions: {},
  lastExportDir: null,
};

/** Interpreta datos arbitrarios como estado de UI, recuperando lo que se pueda. */
export function parseUiState(raw: unknown): UiState {
  const result = UiStateSchema.safeParse(raw ?? {});
  return result.success ? result.data : DEFAULT_UI_STATE;
}
