/* eslint-disable @typescript-eslint/no-explicit-any */
import { Injectable, Logger, mixin, Type } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { BasicAggregateRoot } from '../aggregate/aggregate-root';
import { getModuleOptions } from '../config/nestjs-futkaey.accessor';
import { IdEntity } from '../entity/id.entity';
import { AppRepository } from '../repository/app.repository';
import { RepositoryMixin } from '../repository/repository.mixin';
import { DYNAMIC_ENTITY_METADATA, DynamicEntityMetadata } from './dynamic-entity.decorator';
import type { DynamicSyncResult } from './dynamic.repository';
import {
  createDynamicTable, dropDynamicTable, listDynamicTables, namePattern, sqlFlavorOf,
  syncDynamicTableColumns, tableExists, type SqlFlavor,
} from './dynamic-sql.util';

export interface DynamicRepositoryOptions {
  /** Name of the TypeORM data source to use (the default one when omitted). Lets one app mix databases. */
  dataSourceName?: string;
}

/** Result a read returns when its table/collection does not exist yet (`readMissing: 'empty'`). */
const EMPTY_READ: Record<string, () => unknown> = {
  find: () => [],
  findBy: () => [],
  findOne: () => null,
  findOneBy: () => null,
  findAndCount: () => ({ data: [], total: 0 }),
  findAndCountBy: () => ({ data: [], total: 0 }),
  count: () => 0,
  countBy: () => 0,
  exists: () => false,
  existsBy: () => false,
};

export const DynamicRepositoryMixin = <
  AppEntity extends IdEntity,
  AppModel extends BasicAggregateRoot,
>(
  entityClass: Type<AppEntity>,
  modelClass: Type<AppModel>,
  repositoryOptions: DynamicRepositoryOptions = {},
) => {
  const metadata = DYNAMIC_ENTITY_METADATA.get(entityClass);
  if (!metadata) {
    throw new Error(
      `${entityClass.name} is not a dynamic entity. ` +
      `Make sure it's decorated with @DynamicEntity.`
    );
  }
  const config: DynamicEntityMetadata = metadata;

  @Injectable()
  class DynamicRepositoryImpl {
    readonly #logger = new Logger(`DynamicRepository(${entityClass.name})`);
    readonly #repositoryCache = new Map<string, AppRepository<AppEntity, AppModel>>();
    /** In-flight provisioning, so concurrent first writes share one DDL. Cleared on failure. */
    readonly #provisioning = new Map<string, Promise<void>>();
    /** Names known to exist. Positive-only: a miss is always re-checked. */
    readonly #provisioned = new Set<string>();
    readonly #dataSource: DataSource;

    constructor(@InjectDataSource(repositoryOptions.dataSourceName) dataSource: DataSource) {
      this.#dataSource = dataSource;
      const readOnlyMethods = new Set([
        'find', 'findOne', 'findBy', 'findOneBy', 'findAndCount', 'findAndCountBy',
        'count', 'countBy', 'exists', 'existsBy', 'createQueryBuilder', 'query'
      ]);
      const writeOnlyMethods = new Set([
        'save', 'insert', 'update', 'upsert', 'delete', 'softDelete', 'restore',
        'increment', 'decrement', 'remove', 'softRemove', 'recover', 'clear'
      ]);
      const appRepoMethods = config.readOnly
        ? readOnlyMethods
        : new Set([...readOnlyMethods, ...writeOnlyMethods]);

      return new Proxy(this, {
        get: (target, prop: string | symbol) => {
          if (typeof prop === 'string' && (
            prop === 'dataSource' || prop === 'repositoryCache' || prop === 'collectionReadyCache' ||
            prop === 'extractId' || prop === 'getRepositoryForId' || prop === 'createDynamicRepository' ||
            prop === 'getMongoClient' || prop === 'ensureCollectionReady' || prop === 'ensureIndexes' ||
            prop === 'initCollection' || prop === 'destroyCollection'
          )) {
            const value = (target as any)[prop];
            return typeof value === 'function' ? value.bind(target) : value;
          }

          if (prop === 'isProvisioned') return (id: any) => target.#isProvisioned(target.#requireId(id));
          if (prop === 'syncSchema') {
            return (id?: any) => target.#syncSchema(id === undefined || id === null ? undefined : id);
          }
          if (prop === 'onApplicationBootstrap') return () => target.#syncOnBoot();

          if (typeof prop === 'string' && (prop === 'init' || prop === 'destroy')) {
            if (config.readOnly) {
              return async () => Promise.reject(new Error(
                `${config.entityClass.name} is a read-only dynamic entity (physical tables are ` +
                `owned/populated by an external pipeline); '${prop}' is not supported.`
              ));
            }
            if (config.provision === 'manual') {
              return async () => Promise.reject(new Error(
                `${config.entityClass.name} uses provision: 'manual' (you own its tables); '${prop}' is not supported.`
              ));
            }
            return async (id?: any) => {
              if (id === undefined || id === null) {
                return Promise.reject(new Error('ID is required for init/destroy operations'));
              }
              if (prop === 'init') return target.#provision(id);
              else return target.#destroy(id);
            };
          }

          if (config.readOnly && typeof prop === 'string' && writeOnlyMethods.has(prop)) {
            return () => {
              throw new Error(
                `${config.entityClass.name} is a read-only dynamic entity; '${prop}' is not supported.`
              );
            };
          }

          if (typeof prop === 'string' && appRepoMethods.has(prop)) {
            return async (...args: any[]) => {
              const id = target.#extractId(args);
              if (writeOnlyMethods.has(prop)) {
                if (config.provision === 'lazy') await target.#provision(id);
              } else if (prop in EMPTY_READ && config.readMissing === 'empty' && !(await target.#isProvisioned(id))) {
                return EMPTY_READ[prop]();
              }
              const repo = target.#getRepositoryForId(id);
              return (repo as any)[prop](...args);
            };
          }

          return (target as any)[prop];
        }
      });
    }

    #requireId(id: any): any {
      if (id === undefined || id === null || id === '') {
        throw new Error(`${config.idField} is required.`);
      }
      return id;
    }

    #isMongo(): boolean {
      return this.#dataSource.driver.options.type === 'mongodb';
    }

    #driverType(): string {
      return String(this.#dataSource.driver.options.type);
    }

    #flavor(): SqlFlavor {
      return sqlFlavorOf(this.#driverType());
    }

    #nameOf(id: any): string {
      return config.collectionNameGenerator(id.toString());
    }

    #basePath(): string {
      return this.#dataSource.getMetadata(entityClass).tablePath;
    }

    /** Path the cloned table lives at: same schema/database as the base table unless the name carries its own. */
    #tablePathOf(name: string): string {
      if (name.includes('.')) return name;
      const meta = this.#dataSource.getMetadata(entityClass);
      return this.#dataSource.driver.buildTableName(name, meta.schema, meta.database);
    }

    #extractId(args: any[]): any {
      if (!args || args.length === 0) {
        throw new Error(
          `Cannot extract ${config.idField} from empty arguments. ` +
          `Dynamic repositories require ${config.idField} in all operations.`
        );
      }
      const firstArg = args[0];
      if (firstArg === null || firstArg === undefined) {
        throw new Error(`Cannot extract ${config.idField} from null/undefined argument.`);
      }
      if (Array.isArray(firstArg)) {
        if (firstArg.length === 0) throw new Error(`Cannot extract ${config.idField} from empty array`);
        const id = firstArg[0][config.idField];
        if (id) return id;
      }
      let id = firstArg[config.idField];
      if (id) return id;
      if (firstArg.where) {
        id = firstArg.where[config.idField];
        if (id) return id;
        if (Array.isArray(firstArg.where)) {
          for (const whereClause of firstArg.where) {
            id = whereClause[config.idField];
            if (id) return id;
          }
        }
      }
      throw new Error(
        `Cannot extract ${config.idField} from argument. ` +
        `Dynamic repositories require ${config.idField} to route to the correct collection.`
      );
    }

    // ---- existence -------------------------------------------------------------------------------------------

    async #exists(id: any): Promise<boolean> {
      const name = this.#nameOf(id);
      if (this.#isMongo()) {
        const db = this.#getMongoClient().db();
        return (await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0;
      }
      return tableExists(this.#dataSource, this.#flavor(), this.#driverType(), this.#tablePathOf(name));
    }

    async #isProvisioned(id: any): Promise<boolean> {
      const key = id.toString();
      if (this.#provisioned.has(key)) return true;
      const present = await this.#exists(id);
      if (present) this.#provisioned.add(key);
      return present;
    }

    // ---- provisioning ----------------------------------------------------------------------------------------

    #provision(id: any): Promise<void> {
      const key = id.toString();
      if (this.#provisioned.has(key)) return Promise.resolve();
      const inFlight = this.#provisioning.get(key);
      if (inFlight) return inFlight;
      const run = (async () => {
        if (this.#isMongo()) await this.#createCollection(id);
        else await this.#createTable(id);
        this.#provisioned.add(key);
      })().finally(() => this.#provisioning.delete(key));
      this.#provisioning.set(key, run);
      return run;
    }

    async #createTable(id: any): Promise<void> {
      await createDynamicTable(
        this.#dataSource, this.#flavor(), this.#driverType(), this.#tablePathOf(this.#nameOf(id)), this.#basePath(),
      );
    }

    async #createCollection(id: any): Promise<void> {
      const name = this.#nameOf(id);
      const db = this.#getMongoClient().db();
      if ((await db.listCollections({ name }, { nameOnly: true }).toArray()).length === 0) {
        try {
          await db.createCollection(name);
        } catch (error: any) {
          if (error?.code !== 48) throw error; // 48 = NamespaceExists (lost a race, harmless)
        }
      }
      await this.#ensureIndexes(name);
    }

    async #destroy(id: any): Promise<void> {
      const key = id.toString();
      const name = this.#nameOf(id);
      this.#repositoryCache.delete(`${key}_${config.entityClass.name}`);
      this.#provisioned.delete(key);
      this.#provisioning.delete(key);
      if (this.#isMongo()) {
        try {
          const db = this.#getMongoClient().db();
          if ((await db.listCollections({ name }, { nameOnly: true }).toArray()).length > 0) {
            await db.collection(name).drop();
          }
        } catch (error) {
          throw new Error(
            `Failed to drop collection ${name}: ${error instanceof Error ? error.message : String(error)}`,
            { cause: error },
          );
        }
        return;
      }
      await dropDynamicTable(this.#dataSource, this.#flavor(), this.#driverType(), this.#tablePathOf(name));
    }

    // ---- schema sync -----------------------------------------------------------------------------------------

    async #syncSchema(id?: any): Promise<DynamicSyncResult[]> {
      if (config.readOnly || config.provision === 'manual') {
        throw new Error(
          `${config.entityClass.name}: syncSchema is not available for readOnly/manual dynamic entities.`
        );
      }
      if (this.#isMongo()) return this.#syncMongo(id);
      const flavor = this.#flavor();
      const driverType = this.#driverType();
      const base = this.#basePath();
      let targets: string[];
      if (id !== undefined) {
        const path = this.#tablePathOf(this.#nameOf(id));
        if (!(await tableExists(this.#dataSource, flavor, driverType, path))) return [];
        targets = [path];
      } else {
        const generator = (x: string) => this.#tablePathOf(config.collectionNameGenerator(x));
        targets = await listDynamicTables(this.#dataSource, flavor, driverType, generator, base);
      }
      const results: DynamicSyncResult[] = [];
      for (const path of targets) {
        const added = await syncDynamicTableColumns(this.#dataSource, flavor, driverType, path, base);
        results.push({ name: path, added });
      }
      return results;
    }

    async #syncMongo(id?: any): Promise<DynamicSyncResult[]> {
      const db = this.#getMongoClient().db();
      let names: string[];
      if (id !== undefined) {
        const name = this.#nameOf(id);
        names = (await db.listCollections({ name }, { nameOnly: true }).toArray()).map((c: any) => c.name);
      } else {
        const pattern = namePattern(config.collectionNameGenerator);
        const all: string[] = (await db.listCollections({}, { nameOnly: true }).toArray()).map((c: any) => c.name);
        names = pattern
          ? all.filter(n => n !== config.baseCollectionName
            && n.startsWith(pattern.prefix) && n.endsWith(pattern.suffix))
          : [];
      }
      for (const name of names) await this.#ensureIndexes(name);
      return names.map(name => ({ name, added: [] }));
    }

    async #syncOnBoot(): Promise<void> {
      const enabled = config.syncOnBoot ?? getModuleOptions().dynamic?.syncOnBoot ?? true;
      if (!enabled || config.readOnly || config.provision === 'manual') return;
      try {
        const results = await this.#syncSchema();
        for (const r of results.filter(x => x.added.length > 0)) {
          this.#logger.log(`Added columns [${r.added.join(', ')}] to ${r.name}`);
        }
      } catch (error) {
        this.#logger.warn(`Schema sync on boot skipped: ${error instanceof Error ? error.message : String(error)}`);
      }
    }

    #getRepositoryForId(id: any): AppRepository<AppEntity, AppModel> {
      const cacheKey = `${id.toString()}_${config.entityClass.name}`;
      if (this.#repositoryCache.has(cacheKey)) {
        const cached = this.#repositoryCache.get(cacheKey);
        if (cached) return cached;
      }
      const collectionName = config.collectionNameGenerator(id.toString());
      const repository = this.#createDynamicRepository(collectionName);
      this.#repositoryCache.set(cacheKey, repository);
      return repository;
    }

    #getMongoClient(): any {
      return (this.#dataSource.driver as any).queryRunner.databaseConnection;
    }

    async #ensureIndexes(collectionName: string): Promise<void> {
      const collection = this.#getMongoClient().db().collection(collectionName);
      const typeormMetadata = this.#dataSource.getMetadata(entityClass);
      const indexes: any[] = [];

      if (typeormMetadata.indices && typeormMetadata.indices.length > 0) {
        for (const index of typeormMetadata.indices) {
          const indexKey: any = {};
          for (const col of index.columns) {
            const columnName = typeof col === 'string' ? col : col.propertyName;
            indexKey[columnName] = 1;
          }
          indexes.push({ key: indexKey, unique: index.isUnique || false, sparse: index.isSparse || false, name: index.name });
        }
      }

      if (typeormMetadata.columns) {
        for (const column of typeormMetadata.columns) {
          if ((column as any).isUnique) {
            indexes.push({ key: { [column.propertyName]: 1 }, unique: true, sparse: false });
          }
        }
      }

      if (config.textSearchFields && config.textSearchFields.length > 0) {
        indexes.push({ key: Object.fromEntries(config.textSearchFields.map((f) => [f, 'text'])), name: 'text_search_idx' });
      }

      const columnNames = typeormMetadata.columns.map(c => c.propertyName);
      if (columnNames.includes('deletedAt')) indexes.push({ key: { deletedAt: 1 }, sparse: true });
      if (columnNames.includes('createdAt')) indexes.push({ key: { createdAt: -1 } });
      if (columnNames.includes('updatedAt')) indexes.push({ key: { updatedAt: -1 } });

      if (indexes.length > 0) await collection.createIndexes(indexes);
    }

    #createDynamicRepository(collectionName: string): AppRepository<AppEntity, AppModel> {
      const tablePath = this.#isMongo() ? collectionName : this.#tablePathOf(collectionName);
      const baseRepo = this.#dataSource.getRepository(entityClass);
      const originalMetadata = this.#dataSource.getMetadata(entityClass);

      const metadataProxy = new Proxy(originalMetadata, {
        get: (metaTarget, metaProp) => {
          if (metaProp === 'tableName' || metaProp === 'tableNameWithoutPrefix' || metaProp === 'givenTableName') {
            return collectionName;
          }
          // SQL query builders (SelectQueryBuilder.createFromAlias et al.) read
          // `metadata.tablePath` -- NOT `tableName` -- to populate the alias
          // used for FROM/JOIN generation. Mongo never needed this override
          // (its driver reads `tableName` directly), but omitting it means the
          // FROM clause silently keeps hitting the base/placeholder table for
          // every relational driver. `tablePath` is normally
          // `driver.buildTableName(tableName, schema, database)`; since our
          // override is schema/database-agnostic here, we return the plain
          // collection name -- fine for the common case of same-schema sibling
          // tables.
          if (metaProp === 'tablePath') {
            return tablePath;
          }
          return Reflect.get(metaTarget, metaProp as string | symbol);
        }
      });

      const connectionProxy = new Proxy(this.#dataSource, {
        get: (dsTarget, dsProp) => {
          if (dsProp === 'getMetadata') {
            return (entityTarget: unknown) => {
              if (entityTarget === entityClass || (entityTarget && typeof entityTarget === 'function' && (entityTarget as any).name === entityClass.name)) {
                return metadataProxy;
              }
              return this.#dataSource.getMetadata(entityTarget as never);
            };
          }
          return Reflect.get(dsTarget, dsProp as string | symbol);
        }
      });

      const managerProxy = new Proxy(baseRepo.manager, {
        get: (managerTarget, managerProp) => {
          // TypeORM reads `.dataSource` internally (e.g. `Repository.metadata` getter,
          // `EntityManager.createQueryBuilder`); `.connection` survives only as a deprecated
          // getter. Both are intercepted so the override cannot silently miss for SQL drivers.
          if (managerProp === 'connection' || managerProp === 'dataSource') return connectionProxy;
          return Reflect.get(managerTarget, managerProp as string | symbol);
        }
      });

      const proxiedRepo = new Proxy(baseRepo, {
        get: (target, prop) => {
          if (prop === 'metadata') return metadataProxy;
          if (prop === 'manager') return managerProxy;
          return Reflect.get(target, prop as string | symbol);
        }
      });

      const RepositoryClass = RepositoryMixin(entityClass, modelClass);
      return new RepositoryClass(proxiedRepo);
    }
  }

  return mixin(DynamicRepositoryImpl) as any;
};
