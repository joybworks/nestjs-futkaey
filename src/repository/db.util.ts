/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * Structural type for a document-driver id (e.g. the `ObjectId` class of the `mongodb` package).
 * Declared locally so this package does not need the `mongodb` types at compile time.
 */
export interface ObjectIdLike {
  toHexString(): string;
}

/**
 * How a driver stores ids: `relational` (UUID strings, numbers, ...) or `document` (MongoDB ObjectId).
 * It is derived from the TypeORM driver type, so one process can talk to both kinds of database.
 */
export type IdDialect = 'relational' | 'document';

let configuredDatabaseType: string | undefined;

/** Called by the module with `databaseType`: the default dialect for code that has no repository at hand. */
export const setDatabaseType = (databaseType?: string): void => {
  configuredDatabaseType = databaseType;
};

/** `mongodb` is the only document driver; every other TypeORM driver is relational. */
export const dialectOfType = (driverType?: string): IdDialect | undefined => {
  if (!driverType) return undefined;
  return driverType === 'mongodb' ? 'document' : 'relational';
};

/** The dialect of the configured `databaseType`, or undefined when none is configured. */
export const getDefaultDialect = (): IdDialect | undefined => dialectOfType(configuredDatabaseType);

/**
 * The dialect of a repository, entity manager, data source or driver type string.
 * Falls back to the configured default when the source cannot tell.
 */
export const dialectOf = (source?: any): IdDialect | undefined => {
  if (typeof source === 'string') return dialectOfType(source);
  const type = source?.options?.type
    ?? source?.dataSource?.options?.type
    ?? source?.manager?.dataSource?.options?.type
    ?? source?.manager?.connection?.options?.type;
  return dialectOfType(type) ?? getDefaultDialect();
};

const loadObjectId = (): any => {
  try {
    return require('mongodb').ObjectId;
  } catch {
    return undefined;
  }
};

/**
 * Creates a value suitable for the entity `id` column.
 * `dialect` (or, when omitted, the configured `databaseType`) decides the shape: `document` returns a native
 * ObjectId, `relational` a UUID string. Without any dialect an ObjectId is returned whenever the `mongodb`
 * package is installed (legacy behaviour). In an app that uses both kinds of database always pass the dialect.
 */
export const newId = (inputId?: string | any, dialect?: IdDialect): any => {
  const effective = dialect ?? getDefaultDialect();
  if (effective === 'relational') {
    return inputId ?? generateUUID();
  }
  const ObjectIdClass = loadObjectId();
  if (!ObjectIdClass) {
    if (effective === 'document') throw new Error("The 'mongodb' package is required for document-driver ids.");
    return inputId ?? generateUUID();
  }
  return new ObjectIdClass(inputId);
};

/**
 * Check if a value is a valid primary key for the document driver.
 * Relational id strings (e.g. UUID) are never validated here and report false.
 */
export const isDatabaseId = (inputId: any, dialect?: IdDialect): boolean => {
  if (!inputId) return false;
  if ((dialect ?? getDefaultDialect()) === 'relational') return false;
  const ObjectIdClass = loadObjectId();
  if (!ObjectIdClass) return false;
  try {
    if (inputId instanceof ObjectIdClass) return true;
    if (typeof inputId === 'string') {
      return !!new ObjectIdClass(inputId);
    }
  } catch {
    // Not a valid ObjectId
  }
  return false;
};

/**
 * Convert a value to a Date for database storage
 */
export const toDate = (v: unknown): Date | undefined => {
  if (v instanceof Date) return v;
  return v ? new Date(v as string) : undefined;
};

/** Zero-value sentinel for document-driver `id` columns (24-char hex). */
export const SYSTEM_USER_ID_MONGO = '000000000000000000000000';
/** Zero-value sentinel for relational-driver `id` columns (nil UUID). */
export const SYSTEM_USER_ID_SQL = '00000000-0000-0000-0000-000000000000';

/**
 * Default system user ID for the given database driver `id` column format.
 * Document drivers use a 24-char hex id; relational drivers use the nil UUID.
 * Without a driver type the relational (nil UUID) value is returned.
 */
export const getDefaultSystemUserId = (databaseType?: string): string =>
  databaseType === 'mongodb' ? SYSTEM_USER_ID_MONGO : SYSTEM_USER_ID_SQL;

/** The built-in system id for a dialect. */
export const defaultSystemIdForDialect = (dialect?: IdDialect): string =>
  dialect === 'document' ? SYSTEM_USER_ID_MONGO : SYSTEM_USER_ID_SQL;

/** True for either built-in system id (nil UUID or 24 zeros), as a string or an id object. */
export const isBuiltInSystemId = (value: unknown): boolean => {
  if (value === null || value === undefined) return false;
  const text = String(value);
  return text === SYSTEM_USER_ID_SQL || text === SYSTEM_USER_ID_MONGO;
};

/**
 * Returns true when the repository uses a document driver whose primary key
 * column name differs from the entity `id` property (e.g. maps `id` → `_id`).
 */
export const isMongoDriver = (repository: any): boolean => {
  try {
    const connType = repository?.manager?.dataSource?.options?.type;
    return connType === 'mongodb';
  } catch {
    return false;
  }
};

/**
 * Escape SQL LIKE pattern to regex pattern
 */
export const escapeLikeToRegex = (pattern: string): string => {
  // Convert SQL LIKE pattern (% and _) to regex
  return pattern
    .replace(/[.*+?^${}()|[\]\\]/g, '\\$&') // Escape regex special chars
    .replace(/%/g, '.*')                       // % -> .*
    .replace(/_/g, '.');                       // _ -> .
};

/** Alias for {@link newId}. */
export const newDatabaseId = newId;

/**
 * Alias for toDate
 */
export const toDateForDatabase = toDate;

/**
 * Primary key value for an entity `id` column.
 * Shape depends on the TypeORM driver (UUID string, number, document id, etc.).
 *
 * @example
 * import type { DatabaseId } from '@joyb-works/nestjs-futkaey';
 */
export type DatabaseId = any;

function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
}
