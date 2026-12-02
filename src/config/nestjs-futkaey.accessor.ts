import {
  defaultSystemIdForDialect, getDefaultDialect, type IdDialect, isBuiltInSystemId, setDatabaseType,
} from '../repository/db.util';
import { DEFAULT_AUDIT_CONFIG } from './nestjs-futkaey.constants';
import {
  AuditConfig, ContextFieldConfig, HierarchyLevel, NestjsFutkaeyModuleOptions, SystemUserIdConfig, TenancyConfig,
} from './nestjs-futkaey.interfaces';

function getContextProviderSafe(): unknown {
  try {
    const { ClsServiceManager } = require('nestjs-cls');
    return ClsServiceManager.getClsService();
  } catch {
    return null;
  }
}

/** Read a value from request context (CLS). Used by aggregate root and by app mixins */
export function getContextValue(headerOrKey: string): string | undefined {
  const cls = getContextProviderSafe() as { get(key: string): string } | null;
  if (!cls) return undefined;
  return cls.get(headerOrKey) ?? undefined;
}

let _moduleOptions: NestjsFutkaeyModuleOptions | null = null;

export function setModuleOptions(options: NestjsFutkaeyModuleOptions): void {
  _moduleOptions = options;
  setDatabaseType(options.databaseType);
}

export function getModuleOptions(): NestjsFutkaeyModuleOptions {
  if (!_moduleOptions) {
    return { tenancy: { mode: 'regular' } };
  }
  return _moduleOptions;
}

export function getTenancyConfig(): TenancyConfig {
  return getModuleOptions().tenancy;
}

export function getAuditConfig(): AuditConfig {
  return { ...DEFAULT_AUDIT_CONFIG, ...getModuleOptions().audit };
}

/** Context fields to apply during write/read. For use in contextualize. */
export function getContextFields(): ContextFieldConfig[] {
  return getAuditConfig().contextFields ?? [];
}

const resolveSystemId = (config: SystemUserIdConfig | undefined, dialect: IdDialect | undefined): string | undefined => {
  if (!config) return undefined;
  if (typeof config === 'string') return config;
  return (dialect === 'document' ? config.document : config.relational) ?? config.relational ?? config.document;
};

/**
 * The system id (audit and tenant fallback). `dialect` picks the id format; without it the dialect of the configured
 * `databaseType` is used (nil UUID when none is configured). An explicit configured value always wins.
 */
export function getSystemUserId(dialect?: IdDialect): string {
  const options = getModuleOptions();
  const effective = dialect ?? getDefaultDialect();
  const explicit = resolveSystemId(options.systemUserId, effective);
  if (explicit) return explicit;
  const config = getTenancyConfig();
  if (config.mode === 'multi-tenant' || config.mode === 'custom-hierarchy') {
    const fromTenancy = resolveSystemId(config.systemUserId, effective);
    if (fromTenancy) return fromTenancy;
  }
  return defaultSystemIdForDialect(effective);
}

/**
 * True when `value` is a system id in any id format: the configured one(s) or either built-in one. Used to decide
 * "no tenant", so a system context works the same whichever database a repository talks to.
 */
export function isSystemId(value: unknown): boolean {
  if (value === null || value === undefined || value === '') return false;
  if (isBuiltInSystemId(value)) return true;
  const text = String(value);
  return getSystemUserIds().includes(text);
}

/** Every configured system id (explicit values only, both dialects). */
export function getSystemUserIds(): string[] {
  const options = getModuleOptions();
  const tenancy = getTenancyConfig();
  const configs: (SystemUserIdConfig | undefined)[] = [
    options.systemUserId,
    tenancy.mode === 'regular' ? undefined : tenancy.systemUserId,
  ];
  const ids = new Set<string>();
  for (const config of configs) {
    if (!config) continue;
    if (typeof config === 'string') ids.add(config);
    else {
      if (config.relational) ids.add(config.relational);
      if (config.document) ids.add(config.document);
    }
  }
  return [...ids];
}

export function getHierarchyLevels(): HierarchyLevel[] {
  const config = getTenancyConfig();
  if (config.mode === 'multi-tenant') {
    return [config.tenant];
  }
  if (config.mode === 'custom-hierarchy') {
    return config.hierarchy;
  }
  return [];
}

export function isRegularMode(): boolean {
  return getTenancyConfig().mode === 'regular';
}
