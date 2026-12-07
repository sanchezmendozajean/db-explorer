import type { DbObject, ObjectKind } from '@shared/metadata';
import { quoteIdent } from '@shared/sql-quote';
import type { DbDriver, ObjectRef, Scope } from './drivers/types';

/** Orden de creación: lo que no depende de nada primero; las vistas y rutinas al final. */
const KIND_ORDER: ObjectKind[] = ['sequence', 'table', 'view', 'materializedView', 'function', 'procedure'];

/** Opciones de la generación: cancelación y avance (objetos procesados de un total). */
export interface DatabaseDdlOptions {
  signal?: AbortSignal;
  onProgress?: (done: number, total: number) => void;
}

/** La generación se interrumpió porque el usuario la canceló. */
export class DatabaseDdlCancelled extends Error {
  constructor() {
    super('Generación de DDL cancelada');
  }
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new DatabaseDdlCancelled();
}

/** Mínimo entre avisos de avance, para no inundar el canal en bases locales muy rápidas. */
const PROGRESS_INTERVAL_MS = 100;

function supports(driver: DbDriver, kind: ObjectKind): boolean {
  const c = driver.capabilities;
  switch (kind) {
    case 'materializedView':
      return c.materializedViews;
    case 'function':
      return c.functions;
    case 'procedure':
      return c.procedures;
    case 'sequence':
      return c.sequences;
    default:
      return true;
  }
}

const message = (err: unknown): string =>
  (err instanceof Error ? err.message : String(err)).replace(/\s+/g, ' ');

/** Comentario de línea: los saltos del texto se aplanan para no escapar del comentario. */
const comment = (text: string): string => `-- ${text.replace(/\s+/g, ' ')}`;

type TableItem = { scope: Scope; object: DbObject };

const keyOf = (schema: string, name: string): string => `${schema}\u0000${name}`;

/**
 * Dependencias por clave foránea de cada tabla. Se leen del diagrama del esquema (pocas consultas en
 * total) en lugar de pedir las restricciones tabla por tabla, que en un servidor remoto cuesta una
 * ida y vuelta por tabla. Si el diagrama falla, se recurre a `getConstraints` para ese esquema.
 */
async function dependenciesOf(
  driver: DbDriver,
  tables: TableItem[],
  signal?: AbortSignal,
): Promise<Map<string, string[]>> {
  const deps = new Map<string, string[]>(tables.map((t) => [keyOf(t.scope.schema, t.object.name), []]));
  const scopes = new Map<string, Scope>(tables.map((t) => [t.scope.schema, t.scope]));
  for (const scope of scopes.values()) {
    throwIfAborted(signal);
    try {
      const diagram = await driver.getSchemaDiagram(scope);
      for (const r of diagram.relations) {
        deps
          .get(keyOf(r.from.schema || scope.schema, r.from.table))
          ?.push(keyOf(r.to.schema || scope.schema, r.to.table));
      }
    } catch {
      throwIfAborted(signal);
      for (const t of tables.filter((x) => x.scope.schema === scope.schema)) {
        throwIfAborted(signal);
        const ref: ObjectRef = { ...t.scope, name: t.object.name };
        const constraints = await driver.getConstraints(ref).catch(() => []);
        deps.set(
          keyOf(t.scope.schema, t.object.name),
          constraints
            .filter((c) => c.type === 'foreignKey' && c.references)
            .map((c) => keyOf(c.references!.schema || t.scope.schema, c.references!.table)),
        );
      }
    }
  }
  return deps;
}

/**
 * Ordena las tablas para que cada una se cree después de las que referencia por clave foránea.
 * Si hay ciclos, el orden queda como venía y se informa para que el usuario lo resuelva.
 */
async function sortTables(
  driver: DbDriver,
  tables: TableItem[],
  signal?: AbortSignal,
): Promise<{ ordered: TableItem[]; cyclic: boolean }> {
  const byKey = new Map(tables.map((t) => [keyOf(t.scope.schema, t.object.name), t]));
  const deps = await dependenciesOf(driver, tables, signal);
  const ordered: TableItem[] = [];
  const state = new Map<string, 'visiting' | 'done'>();
  let cyclic = false;
  const visit = (key: string): void => {
    const current = state.get(key);
    if (current === 'done') return;
    if (current === 'visiting') {
      cyclic = true;
      return;
    }
    state.set(key, 'visiting');
    for (const dep of deps.get(key) ?? []) if (dep !== key && byKey.has(dep)) visit(dep);
    state.set(key, 'done');
    ordered.push(byKey.get(key)!);
  };
  for (const key of byKey.keys()) visit(key);
  return { ordered, cyclic };
}

/**
 * Script de creación de toda la base: esquemas, secuencias, tablas (con índices y restricciones),
 * vistas y rutinas, cada uno con el DDL que da el driver. Un objeto que falla no detiene el script:
 * queda un comentario con el motivo. Se puede cancelar con `signal` (lanza `DatabaseDdlCancelled`) y
 * `onProgress` informa los objetos procesados.
 */
export async function databaseDdl(
  driver: DbDriver,
  database: string,
  options: DatabaseDdlOptions = {},
): Promise<string> {
  const { signal, onProgress } = options;
  const engine = driver.engine;
  const sqlServer = driver.capabilities.batchSeparator === 'GO';
  const scopes: Scope[] = driver.capabilities.schemas
    ? (await driver.listSchemas(database)).filter((s) => !s.system).map((s) => ({ database, schema: s.name }))
    : [{ database, schema: database }];

  const found = new Map<ObjectKind, TableItem[]>();
  for (const scope of scopes) {
    for (const kind of KIND_ORDER.filter((k) => supports(driver, k))) {
      throwIfAborted(signal);
      const objects = await driver.listObjects(scope, kind);
      found.set(kind, [...(found.get(kind) ?? []), ...objects.map((object) => ({ scope, object }))]);
    }
  }

  const total = [...found.values()].reduce((n, items) => n + items.length, 0);
  let done = 0;
  let lastReport = 0;
  const report = (): void => {
    const now = Date.now();
    if (done !== total && now - lastReport < PROGRESS_INTERVAL_MS) return;
    lastReport = now;
    onProgress?.(done, total);
  };
  report();

  const blocks: string[] = [comment(`DDL de la base de datos ${database}`)];
  const push = (sql: string): void => {
    blocks.push(sqlServer ? `${sql}\nGO` : sql);
  };

  // Los esquemas predeterminados ya existen; los demás hay que crearlos antes que sus objetos.
  if (driver.capabilities.schemas) {
    const builtin = engine === 'sqlserver' ? 'dbo' : 'public';
    for (const scope of scopes) {
      if (scope.schema === builtin) continue;
      const name = quoteIdent(engine, scope.schema);
      push(engine === 'postgres' ? `CREATE SCHEMA IF NOT EXISTS ${name};` : `CREATE SCHEMA ${name};`);
    }
  }

  for (const kind of KIND_ORDER) {
    let items = found.get(kind) ?? [];
    if (items.length === 0) continue;
    if (kind === 'table') {
      const { ordered, cyclic } = await sortTables(driver, items, signal);
      items = ordered;
      if (cyclic) {
        blocks.push(
          comment(
            'Aviso: hay claves foráneas circulares entre tablas; puede ser necesario crear esas restricciones con ALTER TABLE.',
          ),
        );
      }
    }
    for (const { scope, object } of items) {
      throwIfAborted(signal);
      const where = driver.capabilities.schemas ? `${scope.schema}.${object.name}` : object.name;
      try {
        const ddl = (await driver.getDDL({ ...scope, name: object.name }, kind)).trim();
        push(ddl ? (ddl.endsWith(';') || sqlServer ? ddl : `${ddl};`) : comment(`Sin DDL para ${where}`));
      } catch (err) {
        throwIfAborted(signal);
        push(comment(`No se pudo obtener el DDL de ${where}: ${message(err)}`));
      }
      done++;
      report();
    }
  }
  return `${blocks.join('\n\n')}\n`;
}
