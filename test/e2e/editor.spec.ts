import { expect, test } from '@playwright/test';
import type { ElectronApplication, Page } from '@playwright/test';
import { existsSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { launchApp, pgConfig, tempUserData } from './helpers';

const pg = pgConfig();
const userData = tempUserData();
const workspace = join(userData, 'Documents', 'DB Explorer');
const SHOTS = process.env['DBX_SHOTS'];
let app: ElectronApplication;
let page: Page;

test.describe.configure({ mode: 'serial' });

async function start(): Promise<void> {
  app = await launchApp(userData);
  page = await app.firstWindow();
  page.on('pageerror', (e) => console.log('Error en el renderer:', e.message));
  await page.getByTestId('statusbar').waitFor();
}

const dialog = (): ReturnType<Page['locator']> => page.getByRole('dialog');
const tree = (): ReturnType<Page['locator']> => page.locator('[data-view="connections"] .tree');
const editor = (): ReturnType<Page['locator']> => page.getByTestId('sql-editor');

/** Contenido de settings.json (vacío si todavía no existe: se crea al primer cambio). */
function settingsText(): string {
  const file = join(userData, 'settings.json');
  return existsSync(file) ? readFileSync(file, 'utf8') : '';
}

async function shot(name: string): Promise<void> {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Reemplaza el contenido del editor activo escribiendo como el usuario. */
async function typeInEditor(text: string): Promise<void> {
  await editor().locator('.view-lines').click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.type(text);
}

test.beforeAll(start);

test.afterAll(async () => {
  await app?.close();
});

test('crea una conexión y un script nuevo con Ctrl+N en el espacio de trabajo', async () => {
  await page.getByRole('button', { name: 'Nueva conexión' }).first().click();
  await dialog().getByRole('button', { name: 'PostgreSQL' }).click();
  await dialog().getByLabel('Nombre', { exact: true }).fill('PG Local');
  await dialog().getByLabel('Host').fill(pg.host);
  await dialog().getByLabel('Puerto').fill(String(pg.port));
  await dialog().getByLabel('Base de datos (opcional)').fill(pg.database);
  await dialog().getByLabel('Usuario').fill(pg.user);
  await dialog().getByLabel('Contraseña', { exact: true }).fill(pg.password);
  await dialog().getByRole('button', { name: 'Guardar' }).click();
  await tree()
    .getByRole('treeitem', { name: /PG Local/ })
    .click();
  await page.keyboard.press('Control+N');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-1' })).toBeVisible();
  await expect(editor().locator('.monaco-editor')).toBeVisible();
  expect(existsSync(join(workspace, 'Script-1.sql'))).toBe(true);
  await expect(page.getByTestId('connection-chip')).toContainText('PG Local');
});

test('ejecuta la sentencia bajo el cursor con Ctrl+Enter y muestra la grilla', async () => {
  await typeInEditor('select 1 as uno, 2 as dos;\n\nselect 3 as tres;');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('ArrowUp');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('results-footer')).toContainText('1 fila');
  await expect(page.getByRole('tab', { name: /Resultado 1/ })).toBeVisible();
  await shot('m3-ejecucion');
});

async function clipboard(): Promise<string> {
  return app.evaluate(({ clipboard: cb }) => cb.readText());
}

/** Clic en la grilla (canvas) en coordenadas relativas a su esquina superior izquierda. */
async function clickGrid(x: number, y: number, modifiers: ('Control' | 'Shift')[] = []): Promise<void> {
  const grid = page.getByTestId('results-grid');
  // Glide mide el canvas de forma asíncrona al montarse.
  await expect
    .poll(async () => (await grid.locator('canvas').first().boundingBox())?.width ?? 0)
    .toBeGreaterThan(100);
  const box = await grid.boundingBox();
  if (!box) throw new Error('Grilla no visible');
  for (const m of modifiers) await page.keyboard.down(m);
  await page.mouse.click(box.x + x, box.y + y);
  for (const m of modifiers) await page.keyboard.up(m);
  await expect
    .poll(() => page.evaluate(() => !!document.activeElement?.closest('[data-testid="results-grid"]')))
    .toBe(true);
}

/** Centro horizontal de una columna de la grilla, según los anchos que publica (`data-column-widths`). */
async function columnCenter(index: number): Promise<number> {
  const widths = ((await page.getByTestId('results-grid').getAttribute('data-column-widths')) ?? '')
    .split(',')
    .map(Number);
  return 48 + widths.slice(0, index).reduce((a, b) => a + b, 0) + widths[index]! / 2;
}

async function run(sql: string, shortcut = 'Control+Enter'): Promise<void> {
  await typeInEditor(sql);
  await page.keyboard.press(shortcut);
}

test('numeric y timestamp se muestran y copian sin pérdida ni cambio de zona', async () => {
  await run(
    "select 12345678901234.123456::numeric as importe, '2026-09-30 08:42:52.658'::timestamp as creado, null::text as nada;",
  );
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'importe,creado,nada');
  // Fila 1, columna "importe" (después del marcador de fila de 48 px).
  await clickGrid(await columnCenter(0), 26 + 10);
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+C');
  await expect.poll(clipboard).toBe('12345678901234.123456\t2026-09-30 08:42:52.658\t\r\n');
});

test('Ctrl+Shift+C con dos columnas no contiguas copia solo esas columnas con cabeceras', async () => {
  await run("select g as a, 'x' || g as b, g * 10 as c, 'y' as d from generate_series(1, 3) g;");
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'a,b,c,d');
  await expect(page.getByTestId('results-footer')).toContainText('3 filas');
  // Cabeceras de "a" y "c" (los anchos dependen del contenido).
  await clickGrid(await columnCenter(0), 13);
  await clickGrid(await columnCenter(2), 13, ['Control']);
  await page.keyboard.press('Control+Shift+C');
  await expect.poll(clipboard).toBe('a\tc\r\n1\t10\r\n2\t20\r\n3\t30\r\n');
});

test('"Copiar tabla (con cabeceras)" copia todas las filas aunque haya una sola celda seleccionada', async () => {
  await clickGrid(await columnCenter(0), 26 + 10);
  await page.getByTestId('export-menu').click();
  await page.getByRole('menuitem', { name: 'Copiar tabla (con cabeceras)' }).click();
  await expect.poll(clipboard).toBe('a\tb\tc\td\r\n1\tx1\t10\ty\r\n2\tx2\t20\ty\r\n3\tx3\t30\ty\r\n');
});

test('respeta el límite y "Cargar más" trae el siguiente lote', async () => {
  // También con el Enter del teclado numérico.
  await run('select g from generate_series(1, 1200) g;', 'Control+NumpadEnter');
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'g');
  const footer = page.getByTestId('results-footer');
  await expect(footer).toContainText('500 filas (truncado');
  await footer.getByRole('button', { name: 'Cargar más' }).click();
  await expect(footer).toContainText('1000 filas (truncado');
  await footer.getByRole('button', { name: 'Cargar todo' }).click();
  await expect(footer).toContainText('1200 filas');
  await expect(footer).not.toContainText('truncado');
});

test('SELECT de 200 000 filas sin límite no congela la interfaz', async () => {
  await page.getByLabel('Límite').selectOption('all');
  await typeInEditor('select g, md5(g::text) as h from generate_series(1, 200000) g;');
  await page.keyboard.press('Control+Enter');
  // Mientras llegan los lotes, la UI sigue pintando cuadros.
  let slowest = 0;
  for (let i = 0; i < 5; i++) {
    const start = Date.now();
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(r)));
    slowest = Math.max(slowest, Date.now() - start);
  }
  await expect(page.getByTestId('results-footer')).toContainText(/200.000 filas/, { timeout: 60_000 });
  expect(slowest).toBeLessThan(1000);
  await page.getByLabel('Límite').selectOption('500');
});

test('cancela SELECT pg_sleep(30)', async () => {
  await typeInEditor('select pg_sleep(30);');
  const started = Date.now();
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('execution-timer')).toBeVisible();
  await page.keyboard.press('Control+Shift+Q');
  await expect(page.getByTestId('messages')).toContainText('cancelada', { timeout: 10_000 });
  expect(Date.now() - started).toBeLessThan(10_000);
  await expect(page.getByTestId('execution-timer')).toHaveCount(0);
});

test('un error se marca en el editor y en Mensajes con "Ir a la línea"', async () => {
  await run('select 1;\nselect nocolumna from dbx.clientes;', 'Alt+X');
  await expect(page.getByTestId('messages')).toContainText('nocolumna');
  await expect(page.getByTestId('messages').getByRole('button', { name: 'Ir a la línea 2' })).toBeVisible();
  await expect(editor().locator('.squiggly-error')).toHaveCount(1);
  await expect(editor().locator('.statement-ok')).toHaveCount(1);
  await expect(editor().locator('.statement-error')).toHaveCount(1);
  await shot('m3-error');
});

test('UPDATE sin WHERE pide confirmación y se puede cancelar', async () => {
  await run('update dbx.clientes set nombre = nombre;');
  await expect(dialog()).toContainText('Sentencia sin WHERE');
  await dialog().getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog()).toHaveCount(0);
  await expect(page.getByTestId('execution-timer')).toHaveCount(0);
});

test('guardado automático: 5 s sin escribir y al ejecutar', async () => {
  const file = join(workspace, 'Script-1.sql');
  await typeInEditor('select 42 as autoguardado;');
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 8000 }).toBe('select 42 as autoguardado;');
  await typeInEditor('select 43 as al_ejecutar;');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'al_ejecutar');
  expect(readFileSync(file, 'utf8')).toBe('select 43 as al_ejecutar;');
});

test('un cambio externo se recarga si no hay cambios y no se pisa con el guardado automático', async () => {
  const file = join(workspace, 'Script-1.sql');
  // Sin cambios en el editor: el archivo se recarga solo (watcher).
  writeFileSync(file, 'select 1 as externo;');
  await expect(editor().locator('.view-lines')).toContainText('externo', { timeout: 5000 });
  // Con cambios sin guardar: un cambio externo no se pisa; se avisa al guardar.
  await typeInEditor('select 44;');
  writeFileSync(file, 'cambio externo');
  utimesSync(file, new Date(), new Date(Date.now() + 60_000));
  await expect(page.getByText('Script-1.sql cambió en disco')).toBeVisible({ timeout: 8000 });
  expect(readFileSync(file, 'utf8')).toBe('cambio externo');
  // Comparar muestra disco ↔ editor y desde ahí se decide.
  await page.getByRole('button', { name: 'Comparar' }).click();
  await expect(page.getByTestId('compare-editor').locator('.monaco-diff-editor')).toBeVisible();
  await shot('m5-comparar');
  await page.getByRole('dialog').getByRole('button', { name: 'Sobrescribir' }).click();
  await expect.poll(() => readFileSync(file, 'utf8'), { timeout: 8000 }).toBe('select 44;');
});

test('cerrar la pestaña de un script vacío elimina el archivo', async () => {
  await page.keyboard.press('Control+N');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toBeVisible();
  expect(existsSync(join(workspace, 'Script-2.sql'))).toBe(true);
  await page.keyboard.press('Control+W');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toHaveCount(0);
  await expect.poll(() => existsSync(join(workspace, 'Script-2.sql'))).toBe(false);
});

test('doble clic en la zona vacía de las pestañas y "Nuevo script" del menú crean un script', async () => {
  const bar = page.getByTestId('editor-tabs-bar');
  const box = (await bar.boundingBox())!;
  await bar.dblclick({ position: { x: box.width - 10, y: box.height / 2 } });
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toBeVisible();
  await page.keyboard.press('Control+W');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toHaveCount(0);

  await bar.getByRole('button', { name: 'Nuevo script (Ctrl+N)' }).click();
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toBeVisible();
  await page.keyboard.press('Control+W');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toHaveCount(0);

  await page.getByRole('button', { name: 'Mostrar pestañas abiertas' }).click();
  await page.getByRole('menuitem', { name: /Nuevo script/ }).click();
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toBeVisible();
  await page.keyboard.press('Control+W');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toHaveCount(0);
});

test('Dividir editor (Ctrl+barra invertida) abre un segundo grupo, enfoca cada editor con un clic y se vuelve a juntar', async () => {
  await page.keyboard.press('Control+N');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toBeVisible();
  await page.keyboard.press('Control+Backslash');
  const groups = page.locator('.editor-group');
  await expect(groups).toHaveCount(2);
  await expect(groups.nth(1).getByTestId('editor-tab')).toHaveText(/Script-2/);
  await expect(groups.nth(0).getByTestId('editor-tab')).toHaveText(/Script-1/);
  await expect(editor()).toHaveCount(2);
  // El panel de resultados sigue de una pieza, de ancho completo bajo los dos grupos (como el panel de VS Code).
  await expect(page.getByTestId('results')).toHaveCount(1);
  const [left, right, results] = await Promise.all(
    [groups.nth(0), groups.nth(1), page.getByTestId('results')].map((l) => l.boundingBox()),
  );
  expect(results!.width).toBeGreaterThanOrEqual(left!.width + right!.width - 2);
  expect(results!.y).toBeGreaterThan(Math.max(left!.y + left!.height, right!.y + right!.height) - 2);
  await shot('editor-dividido');
  // Cada grupo conserva su editor: escribir en el derecho no toca el izquierdo.
  await groups.nth(1).getByTestId('sql-editor').locator('.view-lines').click();
  await page.keyboard.type('select 99;');
  await expect(groups.nth(1).getByTestId('sql-editor')).toContainText('select 99;');
  await expect(groups.nth(0).getByTestId('sql-editor')).not.toContainText('select 99;');
  // Un clic en el grupo izquierdo lo enfoca: su pestaña pasa a ser la activa.
  await groups.nth(0).getByTestId('sql-editor').locator('.view-lines').click();
  await expect(groups.nth(0).getByTestId('editor-tab')).toHaveAttribute('aria-selected', 'true');
  // Juntar los grupos devuelve todo al izquierdo.
  await groups.nth(1).getByRole('button', { name: 'Juntar con el grupo izquierdo' }).click();
  await expect(groups).toHaveCount(1);
  await expect(page.getByTestId('editor-tab')).toHaveCount(2);
  // Se deja el espacio como estaba: Script-2 vacío se elimina al cerrarlo.
  await page.getByTestId('editor-tab').filter({ hasText: 'Script-2' }).click();
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Delete');
  await page.keyboard.press('Control+W');
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-2' })).toHaveCount(0);
});

test('Alt+F4 antes de 5 s guarda, y al reabrir se restauran pestaña, cursor y conexión', async () => {
  await typeInEditor('select 1;\nselect 2 as ultima;');
  await page.keyboard.press('End');
  // Alt+F4 lo resuelve Windows enviando el evento close a la ventana: se simula ese mismo evento.
  const closed = app.waitForEvent('close');
  await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.close());
  await closed;
  expect(readFileSync(join(workspace, 'Script-1.sql'), 'utf8')).toBe('select 1;\r\nselect 2 as ultima;');
  await start();
  await expect(page.getByTestId('editor-tab').filter({ hasText: 'Script-1' })).toBeVisible();
  await expect(page.getByTestId('connection-chip')).toContainText('PG Local');
  await expect(page.getByTestId('cursor-position')).toHaveText('Ln 2, Col 20');
});

test('en Producción confirma antes de ejecutar escrituras y tiñe la status bar', async () => {
  await page.getByRole('button', { name: 'Nueva conexión' }).first().click();
  await dialog().getByRole('button', { name: 'PostgreSQL' }).click();
  await dialog().getByLabel('Nombre', { exact: true }).fill('PG Prod');
  await dialog().getByLabel('Entorno').selectOption({ label: 'Producción' });
  await dialog().getByLabel('Host').fill(pg.host);
  await dialog().getByLabel('Puerto').fill(String(pg.port));
  await dialog().getByLabel('Base de datos (opcional)').fill(pg.database);
  await dialog().getByLabel('Usuario').fill(pg.user);
  await dialog().getByLabel('Contraseña', { exact: true }).fill(pg.password);
  await dialog().getByRole('button', { name: 'Guardar' }).click();
  await tree()
    .getByRole('treeitem', { name: /PG Prod/ })
    .click();
  await page.keyboard.press('Control+N');
  await expect(page.getByTestId('connection-chip')).toContainText('PG Prod');
  await expect(page.getByTestId('statusbar')).toHaveClass(/is-prod/);

  // Una lectura no pide confirmación.
  await run('select 1 as lectura;');
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'lectura');

  await run('create temp table t_prod (a int);');
  await expect(dialog()).toContainText('Confirmar ejecución en Producción');
  await expect(dialog()).toContainText('PG Prod');
  await dialog().getByRole('button', { name: 'Ejecutar' }).click();
  await expect(page.getByTestId('messages')).toContainText('CREATE');
  await shot('m3-produccion');
});

/** Texto visible del editor (Monaco usa espacios duros). */
async function editorText(): Promise<string> {
  const text = await editor().locator('.view-lines').innerText();
  return text.replace(/\u00a0/g, ' ');
}

test('atajos del editor: acordes de Monaco, comentar, insertar línea y selectores', async () => {
  await typeInEditor('select a');
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Control+K');
  await page.keyboard.press('Control+U');
  await expect.poll(editorText).toBe('SELECT A');
  await page.keyboard.press('Control+K');
  await page.keyboard.press('Control+L');
  await expect.poll(editorText).toBe('select a');
  await page.keyboard.press('Control+/');
  await expect.poll(editorText).toBe('-- select a');
  // Ctrl+Enter ejecuta; "insertar línea debajo" queda en Ctrl+Alt+Enter.
  await page.keyboard.press('Control+Alt+Enter');
  await expect(editor().locator('.view-line')).toHaveCount(2);

  await page.keyboard.press('Control+9');
  await expect(page.getByTestId('quick-input')).toHaveAttribute(
    'placeholder',
    'Elige la conexión de la pestaña',
  );
  await page.keyboard.press('Escape');
  await page.keyboard.press('Control+0');
  await expect(page.getByTestId('quick-input')).toHaveAttribute(
    'placeholder',
    'Elige el esquema o la base de datos',
  );
  await expect(page.locator('.quick-input-item').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Las acciones de Monaco aparecen en la paleta con su id reasignable.
  await page.keyboard.press('Control+Shift+P');
  await page.getByTestId('quick-input').fill('>editor: mayúsculas');
  await expect(page.locator('.quick-input-item').first()).toBeVisible();
  await page.keyboard.press('Escape');
});

test('el cursor queda justo después del último carácter escrito (fuente medida)', async () => {
  await typeInEditor('select * from Contr');
  const gap = await editor().evaluate((root) => {
    const cursor = root.querySelector('.cursors-layer .cursor')!.getBoundingClientRect();
    const spans = root.querySelectorAll('.view-line span span');
    const last = spans[spans.length - 1]!.getBoundingClientRect();
    return Math.abs(cursor.left - last.right);
  });
  expect(gap).toBeLessThan(2);
});

test('separador de sentencias por línea en blanco desde el menú contextual del editor', async () => {
  await typeInEditor('select 1 as uno\n\nselect 2 as dos\nfrom generate_series(1, 2)');
  // Menú propio de la app (con borde y sombra), no el de Monaco.
  await editor().locator('.view-lines').click({ button: 'right' });
  const menu = page.locator('.menu');
  await expect(menu.getByText('Ejecutar sentencia')).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Formatear sentencia.*Ctrl\+Alt\+F/ })).toBeVisible();
  await expect(page.getByRole('menuitem', { name: /Formatear documento.*Shift\+Alt\+F/ })).toBeVisible();
  await menu.getByText('Separador de sentencias').hover();
  await page.getByRole('menuitem', { name: 'Línea en blanco' }).click();
  await expect.poll(() => settingsText()).toContain('"blankLine"');

  // Cursor en la segunda sentencia (sin punto y coma): se ejecuta solo esa.
  await page.keyboard.press('Control+End');
  await page.keyboard.press('Control+Enter');
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'dos');
  await expect(page.getByTestId('results-footer')).toContainText('2 filas');

  // "Ejecutar script" no corta por líneas en blanco: un WITH con un hueco se ejecuta completo.
  await typeInEditor('with a as (select 7 as siete)\n\nselect * from a');
  await page.keyboard.press('Alt+X');
  await expect(page.getByTestId('results-grid')).toHaveAttribute('data-columns', 'siete');

  // Desde el menú Consulta se vuelve al punto y coma.
  await page.getByRole('menuitem', { name: 'Consulta' }).click();
  await page.getByRole('menuitem', { name: 'Separador de sentencias' }).hover();
  await page.getByRole('menuitem', { name: 'Punto y coma' }).click();
  await expect.poll(() => settingsText()).toContain('"semicolon"');
});

test('los selectores de conexión, base y esquema abren su lista justo debajo', async () => {
  for (const id of ['connection-chip', 'database-chip', 'schema-chip']) {
    const chip = page.getByTestId(id);
    await chip.click();
    const list = page.locator('.quick-input');
    await expect(list.locator('.quick-input-item').first()).toBeVisible();
    const chipBox = (await chip.boundingBox())!;
    const listBox = (await list.boundingBox())!;
    expect(Math.abs(listBox.y - (chipBox.y + chipBox.height))).toBeLessThan(8);
    expect(Math.abs(listBox.x - chipBox.x)).toBeLessThan(8);
    if (id === 'database-chip') await shot('chip-base');
    await page.keyboard.press('Escape');
    await expect(list).toHaveCount(0);
  }
});
