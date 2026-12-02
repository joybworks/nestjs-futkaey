/**
 * A system id for every id format. A plain string is used as is for all databases; use the object form in an app
 * that talks to both a relational and a document database, so each repository gets an id in its own format.
 */
export type SystemUserIdConfig = string | { relational?: string; document?: string };

export type TenancyMode = 'regular' | 'multi-tenant' | 'custom-hierarchy';

export interface HierarchyLevel {
  /** The entity field name, e.g. "companyId", "tenantId", "partnerId" */
  fieldName: string;
  /** The HTTP header name to extract, e.g. "x-company-id", "x-tenant-id" */
  headerName: string;
  /** CLS storage key, defaults to headerName if not provided */
  clsKey?: string;
  /** Whether this level must be present in request context (default: true) */
  required?: boolean;
}

export interface RegularModeConfig {
  mode: 'regular';
}

export interface MultiTenantModeConfig {
  mode: 'multi-tenant';
  tenant: HierarchyLevel;
  systemUserId?: SystemUserIdConfig;
}

export interface CustomHierarchyModeConfig {
  mode: 'custom-hierarchy';
  hierarchy: HierarchyLevel[];
  systemUserId?: SystemUserIdConfig;
}

export type TenancyConfig = RegularModeConfig | MultiTenantModeConfig | CustomHierarchyModeConfig;

/**
 * Configurable context field: applied during contextualize (entity save/read).
 * Consumer registers fields like traceId, etc.
 */
export interface ContextFieldConfig {
  /** Entity/doc property name */
  fieldName: string;
  /** Provider for write. Called during contextualize(access='write'). */
  getValue: () => string | undefined;
  /** When to apply: 'write' (default), 'read', or 'both' */
  applyOn?: 'write' | 'read' | 'both';
}

export interface AuditConfig {
  /** Header name for user ID (default: 'x-user-id') */
  userIdHeader?: string;
  /** CLS key for user ID (default: same as header) */
  userIdClsKey?: string;
  /** Header name for correlation ID (default: 'x-correlation-id') */
  correlationIdHeader?: string;
  /** Whether entities support soft delete (default: true) */
  enableSoftDelete?: boolean;
  /**
   * Custom context fields for entity persistence.
   * Each field's getValue() is called during write (and read when applyOn includes 'read').
   * E.g. [{ fieldName: 'headerField', getValue: () => cls.get('header-field') }]
   */
  contextFields?: ContextFieldConfig[];
}

export interface NestjsFutkaeyModuleOptions {
  tenancy: TenancyConfig;
  audit?: AuditConfig;
  /**
   * System user ID for audit/tenant fallbacks (must match your `id` column format).
   * When omitted, derived from the database driver. In an app that uses a relational and a document database, pass
   * `{ relational, document }` (or leave it out) so every repository gets an id in its own format.
   */
  systemUserId?: SystemUserIdConfig;
  /**
   * The default TypeORM driver type (e.g. `mongodb`, `postgres`, `sqlite`), used where no repository is involved
   * (aggregates, request context, bare `newId()` calls). Repositories always follow their own data source, so with
   * two databases this only picks the default.
   */
  databaseType?: string;
  /** Dynamic entity behaviour that applies to every `@DynamicEntity` unless the entity overrides it. */
  dynamic?: {
    /** Run `syncSchema()` for every dynamic entity at application bootstrap (default: true). Additive and best-effort. */
    syncOnBoot?: boolean;
  };
}

export interface NestjsFutkaeyAsyncOptions {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  imports?: any[];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  useFactory: (...args: any[]) => NestjsFutkaeyModuleOptions | Promise<NestjsFutkaeyModuleOptions>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  inject?: any[];
}
