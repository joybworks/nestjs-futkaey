// Config
export { getAuditConfig, getContextFields, getContextValue, getHierarchyLevels, getModuleOptions, getSystemUserId, getSystemUserIds, getTenancyConfig, isRegularMode, isSystemId, setModuleOptions } from './config/nestjs-futkaey.accessor';
export { MetadataKeys, NESTJS_FUTkaey_CONTEXT_PROVIDER, NESTJS_FUTkaey_OPTIONS } from './config/nestjs-futkaey.constants';
export {
  AuditConfig,
  ContextFieldConfig, CustomHierarchyModeConfig,
  HierarchyLevel, MultiTenantModeConfig, NestjsFutkaeyAsyncOptions, NestjsFutkaeyModuleOptions, RegularModeConfig, SystemUserIdConfig, TenancyConfig,
  TenancyMode
} from './config/nestjs-futkaey.interfaces';
export { NestjsFutkaeyModule } from './config/nestjs-futkaey.module';

// Context
export { ClsContextProvider } from './context/cls-context.provider';
export { ContextRequirement, Public, RequiresContext, TenantScoped } from './context/context.decorators';
export { IContextProvider } from './context/context.interface';
export { ContextMiddleware } from './context/context.middleware';
export { NoopContextProvider } from './context/noop-context.provider';

// Entity
export { AuditableEntity, SqlAuditableEntity } from './entity/auditable.entity';
export { putBackIdForUpdate, removeIdForUpdate, sanitizeId } from './entity/entity.util';
export { IdEntity } from './entity/id.entity';
export { TenantAware, isTenantAware } from './entity/tenant-aware.decorator';

// Aggregate
export { AggregateProp } from './aggregate/aggregate-prop.decorator';
export { BasicAggregateRoot, TenantAggregateRoot } from './aggregate/aggregate-root';
export { AggregateRootMixin } from './aggregate/aggregate-root.factory';
export { AggregateContext, AggregatePropertyOptions, DomainAccess, DomainEventContext, TenantFieldName } from './aggregate/aggregate.interfaces';

// Repository
export { AppRepository } from './repository/app.repository';
export { contextualize, contextualizeArray } from './repository/contextualize.util';
export { defaultSystemIdForDialect, dialectOf, dialectOfType, escapeLikeToRegex, getDefaultDialect, getDefaultSystemUserId, isBuiltInSystemId, isDatabaseId, isMongoDriver, newDatabaseId, newId, toDate, toDateForDatabase } from './repository/db.util';
export type { DatabaseId, IdDialect } from './repository/db.util';
export { DomainEntityInterface, MarshallerMixin } from './repository/marshaller.mixin';
export { RepositoryMixin } from './repository/repository.mixin';
export type { RepositoryInstance } from './repository/repository.mixin';

// Naming
export { SnakeNamingStrategy, snakeCase } from './naming/snake-naming.strategy';

// Dynamic
export { DYNAMIC_ENTITY_METADATA, DynamicEntity, DynamicEntityMetadata, DynamicEntityLifecycleOptions, DynamicProvisionMode, DynamicReadMissing, getDynamicCollectionName, getDynamicEntityClass, isDynamicEntity } from './dynamic/dynamic-entity.decorator';
export { applyEntitySchemas, ensureSchemas } from './repository/schema.util';
export { DynamicRepositoryMixin } from './dynamic/dynamic-repository.mixin';
export type { DynamicRepositoryOptions } from './dynamic/dynamic-repository.mixin';
export {
  assertSafeIdentifier, createDynamicTable, dropDynamicTable, listDynamicTables, namePattern, quoteIdentifier,
  quoteTablePath, splitTablePath, sqlFlavorOf, syncDynamicTableColumns, tableExists,
} from './dynamic/dynamic-sql.util';
export type { SqlExecutor, SqlFlavor, TablePath } from './dynamic/dynamic-sql.util';
export { DynamicRepository } from './dynamic/dynamic.repository';
export type { DynamicSyncResult } from './dynamic/dynamic.repository';

// Operators
export { Regex } from './operators/operators';

// Re-export NestJS CQRS essentials for convenience
export { CommandBus, CqrsModule, EventBus, EventPublisher, QueryBus } from '@nestjs/cqrs';
