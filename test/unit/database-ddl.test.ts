import { describe, expect, it } from 'vitest';
import { DatabaseDdlCancelled, databaseDdl } from '../../src/db-host/database-ddl';
import type { DbDriver } from '../../src/db-host/drivers/types';

/** Driver mínimo: solo lo que usa `databaseDdl`. */
function fakeDriver(engine: 'postgres' | 'sqlserver'): DbDriver {
  const tables = ['pedidos', 'clientes'];
  return {
    engine,
    capabilities: {
      databases: true,
      schemas: true,
      functions: false,
      procedures: false,
      sequences: false,
      triggers: false,
      materializedViews: false,
      cancel: true,
      multipleResultSets: false,
      ...(engine === 'sqlserver' ? { batchSeparator: 'GO' as const } : {}),
    },
    listSchemas: () => Promise.resolve([{ name: 'ventas' }, { name: 'pg_catalog', system: true }]),
    listObjects: (_scope: unknown, kind: string) =>
      Promise.resolve(kind === 'table' ? tables.map((name) => ({ name })) : []),
    getConstraints: (ref: { name: string }) =>
      Promise.resolve(
        ref.name === 'pedidos'
          ? [
              {
                name: 'fk',
                type: 'foreignKey',
                columns: ['c'],
                references: { schema: 'ventas', table: 'clientes', columns: ['id'] },
              },
            ]
          : [],
      ),
    getDDL: (ref: { name: string }) => Promise.resolve(`CREATE TABLE ${ref.name} ()`),
  } as unknown as DbDriver;
}

describe('databaseDdl', () => {
  it('crea el esquema y ordena las tablas según sus claves foráneas', async () => {
    const ddl = await databaseDdl(fakeDriver('postgres'), 'erp');
    expect(ddl).toContain('CREATE SCHEMA IF NOT EXISTS ventas;');
    expect(ddl).not.toContain('pg_catalog');
    expect(ddl.indexOf('CREATE TABLE clientes')).toBeLessThan(ddl.indexOf('CREATE TABLE pedidos'));
    expect(ddl).toContain('CREATE TABLE pedidos ();');
  });

  it('en SQL Server separa cada objeto con GO', async () => {
    const ddl = await databaseDdl(fakeDriver('sqlserver'), 'erp');
    expect(ddl).toContain('CREATE SCHEMA ventas;\nGO');
    expect(ddl).toContain('CREATE TABLE clientes ()\nGO');
  });

  it('ordena con el diagrama del esquema sin pedir las restricciones tabla por tabla', async () => {
    const driver = fakeDriver('postgres');
    let constraintCalls = 0;
    Object.assign(driver, {
      getSchemaDiagram: () =>
        Promise.resolve({
          tables: [],
          relations: [
            {
              name: 'fk',
              from: { schema: 'ventas', table: 'pedidos', columns: ['c'] },
              to: { schema: 'ventas', table: 'clientes', columns: ['id'] },
            },
          ],
        }),
      getConstraints: () => {
        constraintCalls++;
        return Promise.resolve([]);
      },
    });
    const ddl = await databaseDdl(driver, 'erp');
    expect(ddl.indexOf('CREATE TABLE clientes')).toBeLessThan(ddl.indexOf('CREATE TABLE pedidos'));
    expect(constraintCalls).toBe(0);
  });

  it('informa el avance con el total de objetos', async () => {
    const progress: [number, number][] = [];
    await databaseDdl(fakeDriver('postgres'), 'erp', { onProgress: (d, t) => progress.push([d, t]) });
    expect(progress[0]).toEqual([0, 2]);
    expect(progress.at(-1)).toEqual([2, 2]);
  });

  it('se interrumpe al cancelar', async () => {
    const controller = new AbortController();
    const driver = fakeDriver('postgres');
    Object.assign(driver, {
      getDDL: () => {
        controller.abort();
        return Promise.resolve('CREATE TABLE x ()');
      },
    });
    await expect(databaseDdl(driver, 'erp', { signal: controller.signal })).rejects.toBeInstanceOf(
      DatabaseDdlCancelled,
    );
  });
});
