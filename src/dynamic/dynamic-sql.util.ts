/* eslint-disable @typescript-eslint/no-explicit-any */

/** Anything that can run a SQL statement: a DataSource, an EntityManager, a QueryRunner or a bare pg client. */
export interface SqlExecutor {
  query(sql: string, parameters?: any[]): Promise<any>;
}

export type SqlFlavor = 'postgres' | 'mysql' | 'unsupported';

export interface TablePath {
  schema?: string;
  table: string;
}

const POSTGRES_TYPES = new Set(['postgres', 'cockroachdb', 'aurora-postgres']);
const MYSQL_TYPES = new Set(['mysql', 'mariadb', 'aurora-mysql']);
const POSTGRES_MAX_IDENTIFIER = 63;

/** Maps a TypeORM driver type to the SQL dialect family futkaey can provision tables for. */
export function sqlFlavorOf(driverType: string): SqlFlavor {
  if (POSTGRES_TYPES.has(driverType)) return 'postgres';
  if (MYSQL_TYPES.has(driverType)) return 'mysql';
  return 'unsupported';
}

/** Splits `schema.table` (the last dot separates) into its parts. A bare name has no schema. */
export function splitTablePath(path: string): TablePath {
  const dot = path.lastIndexOf('.');
  if (dot <= 0) return { table: path };
  return { schema: path.slice(0, dot), table: path.slice(dot + 1) };
}

/** Rejects names that cannot be a safe identifier (empty, NUL, too long for Postgres). Ids end up in table names. */
export function assertSafeIdentifier(name: string, flavor: SqlFlavor = 'postgres'): void {
  if (!name || name.includes('\0')) {
    throw new Error(`Invalid table name '${name}': empty or contains a NUL character.`);
  }
  if (flavor === 'postgres' && Buffer.byteLength(name) > POSTGRES_MAX_IDENTIFIER) {
    throw new Error(
      `Invalid table name '${name}': longer than ${POSTGRES_MAX_IDENTIFIER} bytes (PostgreSQL truncates it).`
    );
  }
}

/** Quotes one identifier part for the dialect (doubling embedded quote characters). */
export function quoteIdentifier(name: string, flavor: SqlFlavor): string {
  if (flavor === 'mysql') return `\`${name.replace(/`/g, '``')}\``;
  return `"${name.replace(/"/g, '""')}"`;
}

/** Quotes a possibly schema-qualified table path. */
export function quoteTablePath(path: string, flavor: SqlFlavor): string {
  const { schema, table } = splitTablePath(path);
  assertSafeIdentifier(table, flavor);
  if (schema) assertSafeIdentifier(schema, flavor);
  const quotedTable = quoteIdentifier(table, flavor);
  return schema ? `${quoteIdentifier(schema, flavor)}.${quotedTable}` : quotedTable;
}

function requireSupported(flavor: SqlFlavor, driverType: string): asserts flavor is 'postgres' | 'mysql' {
  if (flavor === 'unsupported') {
    throw new Error(
      `Automatic table provisioning is not supported for the '${driverType}' driver. ` +
      `Use provision: 'manual' and create the per-instance tables yourself (migration or script).`
    );
  }
}

export async function tableExists(
  executor: SqlExecutor, flavor: SqlFlavor, driverType: string, path: string,
): Promise<boolean> {
  requireSupported(flavor, driverType);
  if (flavor === 'postgres') {
    const rows = await executor.query('SELECT to_regclass($1) IS NOT NULL AS present', [quoteTablePath(path, flavor)]);
    return !!rows?.[0]?.present;
  }
  const { schema, table } = splitTablePath(path);
  const rows = await executor.query(
    'SELECT 1 AS present FROM information_schema.tables WHERE table_schema = COALESCE(?, DATABASE()) ' +
    'AND table_name = ? LIMIT 1',
    [schema ?? null, table],
  );
  return Array.isArray(rows) && rows.length > 0;
}

/** Clones `basePath` (columns, defaults, constraints, indexes) into `targetPath`. Safe to run concurrently. */
export async function createDynamicTable(
  executor: SqlExecutor, flavor: SqlFlavor, driverType: string, targetPath: string, basePath: string,
): Promise<void> {
  requireSupported(flavor, driverType);
  if (!(await tableExists(executor, flavor, driverType, basePath))) {
    throw new Error(
      `Base table '${basePath}' does not exist, so '${targetPath}' cannot be cloned from it. ` +
      `Create the base table first (TypeORM synchronize or a migration).`
    );
  }
  const target = quoteTablePath(targetPath, flavor);
  const base = quoteTablePath(basePath, flavor);
  const sql = flavor === 'postgres'
    ? `CREATE TABLE IF NOT EXISTS ${target} (LIKE ${base} INCLUDING ALL)`
    : `CREATE TABLE IF NOT EXISTS ${target} LIKE ${base}`;
  await executor.query(sql);
}

export async function dropDynamicTable(
  executor: SqlExecutor, flavor: SqlFlavor, driverType: string, path: string,
): Promise<void> {
  requireSupported(flavor, driverType);
  await executor.query(`DROP TABLE IF EXISTS ${quoteTablePath(path, flavor)}`);
}

async function columnsOf(executor: SqlExecutor, path: string): Promise<Map<string, string>> {
  const rows: Array<{ name: string; type: string }> = await executor.query(
    'SELECT a.attname AS name, format_type(a.atttypid, a.atttypmod) AS type FROM pg_attribute a ' +
    'WHERE a.attrelid = to_regclass($1) AND a.attnum > 0 AND NOT a.attisdropped AND a.attgenerated = \'\'',
    [quoteTablePath(path, 'postgres')],
  );
  return new Map(rows.map(r => [r.name, r.type]));
}

/**
 * Additive sync: adds the columns the base table has and the clone lacks (name and type only; defaults and
 * constraints are not copied). Never drops or alters anything. PostgreSQL only. Returns the added column names.
 */
export async function syncDynamicTableColumns(
  executor: SqlExecutor, flavor: SqlFlavor, driverType: string, targetPath: string, basePath: string,
): Promise<string[]> {
  if (flavor !== 'postgres') {
    throw new Error(`syncSchema is only supported for PostgreSQL-family drivers (got '${driverType}').`);
  }
  const base = await columnsOf(executor, basePath);
  const current = await columnsOf(executor, targetPath);
  const added: string[] = [];
  for (const [name, type] of base) {
    if (current.has(name)) continue;
    await executor.query(
      `ALTER TABLE ${quoteTablePath(targetPath, flavor)} ` +
      `ADD COLUMN IF NOT EXISTS ${quoteIdentifier(name, flavor)} ${type}`,
    );
    added.push(name);
  }
  return added;
}

const ID_MARKER = '__futkaey_id__';

/** Splits the name generator into the fixed text before and after the id, e.g. `lookup_` and ``. */
export function namePattern(generator: (id: string) => string): { prefix: string; suffix: string } | undefined {
  const sample = generator(ID_MARKER);
  const at = sample.indexOf(ID_MARKER);
  if (at < 0) return undefined;
  return { prefix: sample.slice(0, at), suffix: sample.slice(at + ID_MARKER.length) };
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, m => `\\${m}`);
}

/** Lists existing per-instance tables (PostgreSQL), excluding the base table. Returns schema-qualified paths. */
export async function listDynamicTables(
  executor: SqlExecutor, flavor: SqlFlavor, driverType: string,
  generator: (id: string) => string, basePath: string,
): Promise<string[]> {
  if (flavor !== 'postgres') {
    throw new Error(`Listing dynamic tables is only supported for PostgreSQL-family drivers (got '${driverType}').`);
  }
  const pattern = namePattern(generator);
  if (!pattern) return [];
  const base = splitTablePath(basePath);
  const { schema: genSchemaPrefix } = splitTablePath(pattern.prefix);
  const like = `${escapeLike(splitTablePath(pattern.prefix).table)}%${escapeLike(pattern.suffix)}`;
  const schema = genSchemaPrefix ?? base.schema ?? null;
  const rows: Array<{ schema: string; name: string }> = await executor.query(
    'SELECT n.nspname AS schema, c.relname AS name FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace ' +
    'WHERE c.relkind = \'r\' AND n.nspname = COALESCE($1, current_schema()) AND c.relname LIKE $2',
    [schema, like],
  );
  return rows
    .filter(r => !(r.name === base.table && (base.schema ?? r.schema) === r.schema))
    .map(r => `${r.schema}.${r.name}`);
}
