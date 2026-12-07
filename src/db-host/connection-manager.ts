import type { ConnectionConfig, Engine, ServerInfo } from '@shared/connection';
import type { ObjectKind, SchemaDiagram, TableDetails, TreeNodeData, TreeNodeRef } from '@shared/metadata';
import type {
  ApplyChangesRequest,
  ApplyChangesResult,
  ExecuteRequest,
  ExecuteSummary,
  ExportRequest,
  ExportSummary,
  FetchMoreRequest,
  FetchMoreResult,
} from '@shared/query';
import type { DbDriver, ObjectRef } from './drivers/types';
import { DriverError } from './drivers/types';
import { MariaDbDriver } from './drivers/mariadb/mariadb-driver';
import { PostgresDriver } from './drivers/postgres/postgres-driver';
import { SqliteDriver } from './drivers/sqlite/sqlite-driver';
import { SqlServerDriver } from './drivers/sqlserver/sqlserver-driver';
import type { EmitQueryEvent } from './query-runner';
import { QueryRunner } from './query-runner';
import { DatabaseDdlCancelled, databaseDdl } from './database-ddl';
import { childrenOf } from './tree';

export type DriverFactory = (engine: Engine) => DbDriver;

export const defaultDriverFactory: DriverFactory = (engine) => {
  switch (engine) {
    case 'postgres':
      return new PostgresDriver();
    case 'sqlite':
      return new SqliteDriver();
    case 'sqlserver':
      return new SqlServerDriver();
    case 'mariadb':
      return new MariaDbDriver();
  }
};

interface OpenConnection {
  config: ConnectionConfig;
  driver: DbDriver;
}

/**
 * Conexiones abiertas en el db-host: una de metadatos por conexión configurada
 * y las sesiones de editor (en `QueryRunner`). Las contraseñas solo viven
 * aquí, en memoria, mientras la conexión está abierta.
 */
export class ConnectionManager {
  private readonly open = new Map<string, OpenConnection>();
  readonly queries: QueryRunner;
  /** Generaciones de DDL en curso, por id de operación (para cancelarlas). */
  private readonly operations = new Map<string, AbortController>();

  constructor(
    private readonly createDriver: DriverFactory = defaultDriverFactory,
    private readonly emit: EmitQueryEvent = () => undefined,
  ) {
    this.queries = new QueryRunner((id) => this.get(id).driver, emit);
  }

  /** Conecta y desconecta de inmediato; no conserva nada. */
  async test(config: ConnectionConfig, secret?: string): Promise<ServerInfo> {
    const driver = this.createDriver(config.engine);
    try {
      return await driver.connect(config, secret);
    } finally {
      await driver.disconnect().catch(() => undefined);
    }
  }

  async connect(config: ConnectionConfig, secret?: string): Promise<ServerInfo> {
    await this.disconnect(config.id);
    const driver = this.createDriver(config.engine);
    try {
      const info = await driver.connect(config, secret);
      this.open.set(config.id, { config, driver });
      return info;
    } catch (err) {
      await driver.disconnect().catch(() => undefined);
      throw err;
    }
  }

  async disconnect(id: string): Promise<void> {
    await this.queries.closeConnection(id);
    const conn = this.open.get(id);
    if (!conn) return;
    this.open.delete(id);
    await conn.driver.disconnect().catch(() => undefined);
  }

  async disconnectAll(): Promise<void> {
    await Promise.all([...this.open.keys()].map((id) => this.disconnect(id)));
  }

  isOpen(id: string): boolean {
    return this.open.has(id);
  }

  async children(id: string, ref: TreeNodeRef): Promise<TreeNodeData[]> {
    const conn = this.get(id);
    return childrenOf(conn.driver, conn.config, ref);
  }

  countRows(id: string, ref: ObjectRef): Promise<number> {
    return this.get(id).driver.countRows(ref);
  }

  /** Columnas, índices y restricciones (pestaña de objeto y clave para editar en la grilla). */
  async tableDetails(id: string, ref: ObjectRef, kind: ObjectKind): Promise<TableDetails> {
    const { driver } = this.get(id);
    const columns = await driver.getColumns(ref);
    if (kind !== 'table') return { columns, indexes: [], constraints: [] };
    const [indexes, constraints] = [await driver.getIndexes(ref), await driver.getConstraints(ref)];
    return { columns, indexes, constraints };
  }

  /** Tablas y claves foráneas de un esquema para el diagrama ER (specs/13). */
  schemaDiagram(id: string, scope: { database: string; schema: string }): Promise<SchemaDiagram> {
    return this.get(id).driver.getSchemaDiagram(scope);
  }

  ddl(id: string, ref: ObjectRef, kind: ObjectKind): Promise<string> {
    return this.get(id).driver.getDDL(ref, kind);
  }

  /** DDL de toda la base; avanza con eventos `ddl-progress` y se interrumpe con `cancelOperation`. */
  async databaseDdl(id: string, database: string, operationId: string): Promise<string> {
    const driver = this.get(id).driver;
    const controller = new AbortController();
    this.operations.set(operationId, controller);
    try {
      return await databaseDdl(driver, database, {
        signal: controller.signal,
        onProgress: (done, total) => this.emit({ type: 'ddl-progress', queryId: operationId, done, total }),
      });
    } catch (err) {
      if (err instanceof DatabaseDdlCancelled) throw new DriverError(err.message, 'cancelled');
      throw err;
    } finally {
      this.operations.delete(operationId);
    }
  }

  /** Cancela una operación larga de metadatos; devuelve si existía. */
  cancelOperation(operationId: string): boolean {
    const controller = this.operations.get(operationId);
    controller?.abort();
    return controller !== undefined;
  }

  async saveRoutine(id: string, ref: ObjectRef, kind: ObjectKind, definition: string): Promise<void> {
    const { driver, config } = this.get(id);
    if (config.readOnly) throw new DriverError('La conexión es de solo lectura', 'read-only');
    await driver.replaceRoutine(ref, kind, definition);
  }

  /** Operaciones sobre bases de datos: las que modifican el servidor se rechazan en conexiones de solo lectura. */
  private writable(id: string): DbDriver {
    const { driver, config } = this.get(id);
    if (config.readOnly) throw new DriverError('La conexión es de solo lectura', 'read-only');
    return driver;
  }

  async createDatabase(id: string, name: string): Promise<void> {
    return await this.writable(id).createDatabase(name);
  }

  async dropDatabase(id: string, database: string): Promise<void> {
    return await this.writable(id).dropDatabase(database);
  }

  async renameDatabase(id: string, database: string, newName: string): Promise<void> {
    return await this.writable(id).renameDatabase(database, newName);
  }

  /** El respaldo solo lee la base, así que se permite en conexiones de solo lectura. */
  async backupDatabase(id: string, database: string, path: string): Promise<string> {
    return await this.get(id).driver.backupDatabase(database, path);
  }

  async restoreDatabase(id: string, database: string, path: string): Promise<void> {
    return await this.writable(id).restoreDatabase(database, path);
  }

  apply(req: ApplyChangesRequest): Promise<ApplyChangesResult> {
    return this.queries.apply(req);
  }

  export(req: ExportRequest): Promise<ExportSummary> {
    if (req.source.kind === 'query') this.get(req.source.connectionId);
    return this.queries.export(req);
  }

  execute(req: ExecuteRequest): Promise<ExecuteSummary> {
    return this.queries.execute(req);
  }

  fetchMore(req: FetchMoreRequest): Promise<FetchMoreResult> {
    return this.queries.fetchMore(req);
  }

  private get(id: string): OpenConnection {
    const conn = this.open.get(id);
    if (!conn) throw new DriverError('La conexión no está abierta', 'not-connected');
    return conn;
  }
}
