/* eslint-disable @typescript-eslint/no-explicit-any */
import {
  getContextFields, getHierarchyLevels, getSystemUserId, isRegularMode, isSystemId,
} from '../config/nestjs-futkaey.accessor';
import { sanitizeId } from '../entity/entity.util';
import { isTenantAware } from '../entity/tenant-aware.decorator';
import { type IdDialect, newId } from './db.util';

/**
 * Get the tenant context value for a specific field from CLS
 */
function getContextValue(headerOrKey: string): string | undefined {
  try {
    const { ClsServiceManager } = require('nestjs-cls');
    const cls = ClsServiceManager.getClsService();
    return cls?.get(headerOrKey) ?? undefined;
  } catch {
    return undefined;
  }
}

/**
 * Get the tenant ID as a database ID for the given hierarchy level, in the id format of `dialect`.
 * A system id arriving in the other database's format (nil UUID vs 24 zeros) is mapped to this dialect's own one.
 */
function getTenantId(clsKey: string, dialect?: IdDialect): any | undefined {
  const value = getContextValue(clsKey);
  if (!value) return undefined;
  const raw = isSystemId(value) ? getSystemUserId(dialect) : value;
  try {
    return newId(raw, dialect);
  } catch {
    return raw;
  }
}

/**
 * Contextualize a single document/query with tenant fields.
 * In regular mode, only maps the `id` property when the driver requires it.
 * In tenant modes, injects configured tenant field values.
 *
 * @param forMongo When true, map `id` to the driver's primary key column (e.g. `_id`).
 * @param dialect The id format of the database the document goes to. Defaults to `document` when `forMongo`, else
 *                to the configured `databaseType`.
 */
export function contextualize<T>(
  entityClass: any,
  doc: T,
  access: 'read' | 'write' = 'read',
  forMongo = false,
  dialect?: IdDialect,
): T {
  const docTyped: any = doc as any;
  const effectiveDialect: IdDialect | undefined = dialect ?? (forMongo ? 'document' : undefined);

  const contextFields = getContextFields();
  for (const field of contextFields) {
    const applyOn = field.applyOn ?? 'write';
    const shouldApply = access === 'write'
      ? (applyOn === 'write' || applyOn === 'both')
      : (applyOn === 'read' || applyOn === 'both');
    if (shouldApply) {
      const value = field.getValue();
      if (value !== undefined) {
        docTyped[field.fieldName] = value;
      }
    }
  }

  if (isRegularMode() || !isTenantAware(entityClass)) {
    return sanitizeId(docTyped, forMongo);
  }

  const levels = getHierarchyLevels();

  for (const level of levels) {
    const clsKey = level.clsKey ?? level.headerName;
    const tenantValue = getTenantId(clsKey, effectiveDialect);

    const isSystemUser = tenantValue ? isSystemId(tenantValue) : true;

    if (access === 'write') {
      const currentValue = docTyped[level.fieldName];
      const isCurrentSystemOrEmpty = !currentValue || isSystemId(currentValue);
      if (tenantValue && isCurrentSystemOrEmpty) {
        docTyped[level.fieldName] = tenantValue;
      } else if (!currentValue) {
        const systemUserId = getSystemUserId(effectiveDialect);
        try {
          docTyped[level.fieldName] = newId(systemUserId, effectiveDialect);
        } catch {
          docTyped[level.fieldName] = systemUserId;
        }
      }
    } else if (tenantValue && !isSystemUser) {
      docTyped[level.fieldName] = tenantValue;
    }
  }

  return sanitizeId(docTyped, forMongo);
}

/**
 * Contextualize an array of documents
 */
export function contextualizeArray<T>(
  entityClass: any,
  docs: T[],
  access: 'read' | 'write' = 'read',
  forMongo = false,
  dialect?: IdDialect,
): T[] {
  return docs.map(doc => contextualize(entityClass, doc, access, forMongo, dialect));
}
