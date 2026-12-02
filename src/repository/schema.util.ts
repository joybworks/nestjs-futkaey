import { getMetadataArgsStorage } from 'typeorm';
import { assertSafeIdentifier, quoteIdentifier, type SqlExecutor } from '../dynamic/dynamic-sql.util';

/**
 * Distinct database schemas declared by registered entities (`@Entity({ schema })`, `@DynamicEntity({ schema })`).
 * Pure metadata read, no database access. Call it after your entity classes are imported.
 */
export function applyEntitySchemas(): string[] {
  const schemas = new Set<string>();
  for (const table of getMetadataArgsStorage().tables) {
    if (table.schema) schemas.add(table.schema);
  }
  return [...schemas];
}

/**
 * Creates the given schemas when missing (PostgreSQL syntax). Run it BEFORE the DataSource initializes, because
 * TypeORM `synchronize` needs the schema to exist, e.g. with a bare `pg` client in your bootstrap:
 * `await ensureSchemas(client, applyEntitySchemas())`.
 */
export async function ensureSchemas(executor: SqlExecutor, schemas: string[]): Promise<void> {
  for (const schema of schemas) {
    assertSafeIdentifier(schema);
    await executor.query(`CREATE SCHEMA IF NOT EXISTS ${quoteIdentifier(schema, 'postgres')}`);
  }
}
