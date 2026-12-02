import { DefaultNamingStrategy, NamingStrategyInterface } from 'typeorm';

/**
 * `fooBar` -> `foo_bar`, `HTTPServer` -> `http_server`, `address2Line` -> `address2_line`.
 * Same rules as TypeORM 0.3's `snakeCase`, so existing table and column names do not change.
 */
export function snakeCase(str: string): string {
  return str
    .replace(/([A-Z])([A-Z])([a-z])/g, '$1_$2$3') // ABc -> a_bc
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2') // aC -> a_c
    .toLowerCase();
}

/**
 * Maps entity class and property names to snake_case table and column names.
 * Explicit names given in `@Entity('name')` / `@Column({ name })` are kept as written.
 *
 * ```ts
 * TypeOrmModule.forRoot({ type: 'postgres', url, namingStrategy: new SnakeNamingStrategy() });
 * ```
 */
export class SnakeNamingStrategy extends DefaultNamingStrategy implements NamingStrategyInterface {
  override tableName(className: string, customName: string | undefined): string {
    return customName ? customName : snakeCase(className);
  }

  override columnName(propertyName: string, customName: string | undefined, embeddedPrefixes: string[]): string {
    return snakeCase(embeddedPrefixes.concat('').join('_')) + (customName ? customName : snakeCase(propertyName));
  }

  override relationName(propertyName: string): string {
    return snakeCase(propertyName);
  }

  override joinColumnName(relationName: string, referencedColumnName: string): string {
    return snakeCase(`${relationName}_${referencedColumnName}`);
  }

  override joinTableName(
    firstTableName: string,
    secondTableName: string,
    firstPropertyName: string,
    _secondPropertyName: string,
  ): string {
    return snakeCase(`${firstTableName}_${firstPropertyName.replace(/\./gi, '_')}_${secondTableName}`);
  }

  override joinTableColumnName(tableName: string, propertyName: string, columnName?: string): string {
    return snakeCase(`${tableName}_${columnName ? columnName : propertyName}`);
  }

  override joinTableInverseColumnName(tableName: string, propertyName: string, columnName?: string): string {
    return this.joinTableColumnName(tableName, propertyName, columnName);
  }

  classTableInheritanceParentColumnName(parentTableName: string, parentTableIdPropertyName: string): string {
    return snakeCase(`${parentTableName}_${parentTableIdPropertyName}`);
  }

  eagerJoinRelationAlias(alias: string, propertyPath: string): string {
    return `${alias}__${propertyPath.replace('.', '_')}`;
  }
}
