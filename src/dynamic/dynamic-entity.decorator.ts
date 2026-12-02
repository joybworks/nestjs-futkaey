/* eslint-disable @typescript-eslint/no-explicit-any */
import { Type } from '@nestjs/common';
import { Entity } from 'typeorm';

export const DYNAMIC_ENTITY_METADATA = new Map<Type<any>, DynamicEntityMetadata>();

export interface DynamicEntityMetadata {
  baseCollectionName: string;
  collectionNameGenerator: (id: string) => string;
  entityClass: Type<any>;
  idField: string;
  textSearchFields?: string[];
  /**
   * Marks this dynamic entity as read-only: the generated repository only
   * exposes find/count/query-style methods (no save/insert/update/upsert/
   * delete/softDelete/restore/increment/decrement/remove/softRemove/
   * recover/clear), and `init`/`destroy` (collection lifecycle) are
   * rejected rather than attempted.
   */
  readOnly?: boolean;
  /** When the per-instance table/collection is created. See {@link DynamicProvisionMode}. Default `lazy`. */
  provision: DynamicProvisionMode;
  /** What reads do when the table/collection does not exist yet. See {@link DynamicReadMissing}. Default `empty`. */
  readMissing: DynamicReadMissing;
  /** Overrides the module-wide `dynamic.syncOnBoot` for this entity. */
  syncOnBoot?: boolean;
}

/**
 * - `lazy`: created right before the first write (default).
 * - `eager`: created only by an explicit `init(id)`; writes never create it.
 * - `manual`: futkaey never creates or drops it (`init`/`destroy` are rejected); you own the DDL.
 */
export type DynamicProvisionMode = 'lazy' | 'eager' | 'manual';

/**
 * - `empty`: reads on a missing table/collection return an empty result (`[]`, `null`, `0`, `false`).
 * - `throw`: reads are passed to the database, which raises its own error.
 */
export type DynamicReadMissing = 'empty' | 'throw';

export interface DynamicEntityLifecycleOptions {
  idField: string;
  textSearchFields?: string[];
  readOnly?: boolean;
  provision?: DynamicProvisionMode;
  readMissing?: DynamicReadMissing;
  syncOnBoot?: boolean;
  /** Relational schema of the base table and its clones (e.g. `app`). Ignored by MongoDB. */
  schema?: string;
}

export function DynamicEntity(
  options:
    | ({ baseName: string } & DynamicEntityLifecycleOptions)
    | ({ collectionNameGenerator: (id: string) => string } & DynamicEntityLifecycleOptions)
): ClassDecorator {
  return (target: any) => {
    let idField: string;
    let collectionNameGenerator: (id: string) => string;
    let baseCollectionName: string;

    if ('baseName' in options && 'idField' in options) {
      idField = options.idField;
      baseCollectionName = options.baseName;
      collectionNameGenerator = (id: string) => `${options.baseName}_${id}`;
    } else if ('collectionNameGenerator' in options) {
      collectionNameGenerator = options.collectionNameGenerator;
      const funcStr = collectionNameGenerator.toString();
      const paramMatch = funcStr.match(/\(([^)]+)\)|([a-zA-Z_$][a-zA-Z0-9_$]*)\s*=>/);
      idField = options.idField ?? (paramMatch ? (paramMatch[1] || paramMatch[2]).trim() : 'id');
      baseCollectionName = collectionNameGenerator('default');
    } else {
      throw new Error(
        `${target.name}: @DynamicEntity requires either ` +
        `{baseName, idField} or {collectionNameGenerator, idField}`
      );
    }

    DYNAMIC_ENTITY_METADATA.set(target, {
      baseCollectionName,
      collectionNameGenerator,
      entityClass: target,
      idField,
      textSearchFields: options.textSearchFields,
      readOnly: options.readOnly ?? false,
      provision: options.provision ?? 'lazy',
      readMissing: options.readMissing ?? 'empty',
      syncOnBoot: options.syncOnBoot,
    });

    const entityDecorator = Entity({ name: baseCollectionName, schema: options.schema });
    return entityDecorator(target);
  };
}

export function getDynamicEntityClass<T>(entityClass: Type<T>, id: string): Type<T> {
  const metadata = DYNAMIC_ENTITY_METADATA.get(entityClass);
  if (!metadata) {
    throw new Error(`Entity ${entityClass.name} is not decorated with @DynamicEntity.`);
  }
  const collectionName = metadata.collectionNameGenerator(id);
  const DynamicClass = class extends (entityClass as any) {
    static __collectionName = collectionName;
    static __isDynamic = true;
    static __baseClass = entityClass;
  };
  Object.defineProperty(DynamicClass, 'name', { value: `${entityClass.name}_${id}`, writable: false });
  return DynamicClass as unknown as Type<T>;
}

export function isDynamicEntity(entityClass: Type<any>): boolean {
  return DYNAMIC_ENTITY_METADATA.has(entityClass);
}

export function getDynamicCollectionName(entityClass: Type<any>, id: string): string {
  const metadata = DYNAMIC_ENTITY_METADATA.get(entityClass);
  if (!metadata) throw new Error(`Entity ${entityClass.name} is not a dynamic entity`);
  return metadata.collectionNameGenerator(id);
}
