# NestJS Futkaey

> **Say it right:** **FOO-t-keh** (Φούτ και — from Greek "Fut and").  
> *Fut* (φούτ) = "FOO-t" — the **t** is pronounced, not silent. *Kai* (και) = "keh".

NestJS Futkaey is a library that brings **Domain-Driven Design (DDD)** patterns to NestJS applications backed by TypeORM. It provides configurable multi-tenancy, aggregate roots, repository abstractions, and dynamic entities—**dramatically reducing the infrastructure layer** so you can focus on domain logic.

## Why Futkaey?

In traditional DDD + NestJS setups, you spend significant effort building:

- Request context propagation (tenant, user, correlation ID)
- Tenant-scoped repository filters
- Domain ↔ persistence mapping
- Audit fields (createdBy, updatedBy, soft delete)
- Aggregate roots with event sourcing semantics

Futkaey provides all of this out of the box. Your **infrastructure layer becomes a thin integration**—you declare entities, domain models, and repositories; Futkaey handles context, tenancy, and marshalling.

### Core philosophy

1. **Domain first** — Your aggregates, entities, and value objects are the center. Persistence adapts to them.
2. **Configurable tenancy** — Tenancy is not hardcoded. Use `tenantId`, `companyId`, `customerId`, or any hierarchy you need.
3. **Infrastructure as composition** — Mix in repositories; no boilerplate for tenant scoping or marshalling.
4. **Request context** — Tenant, user, correlation ID flow through the request without passing them explicitly.

## Features

- **Configurable multi-tenancy** — Regular, single-tenant, or custom hierarchy (e.g. `tenantId` → `companyId` → `customerId`)
- **Dynamic tenant fields** — Use `tenantId`, `companyId`, `customerId`, or any field name you choose
- **Aggregate roots** — `BasicAggregateRoot` and `TenantAggregateRoot` with `@AggregateProp`, domain events, and context
- **Repository mixin** — `RepositoryMixin(Entity, Model)` for automatic tenant filtering and entity↔domain mapping
- **Dynamic entities** — Per-aggregate collections (e.g. `card_xyz_transactions`) with `@DynamicEntity` and `DynamicRepository`
- **CQRS-ready** — Integrates with `@nestjs/cqrs`
- **Audit trail** — `createdBy`, `updatedBy`, `deletedBy`, soft delete
- **Multi-driver** — Works with TypeORM drivers (PostgreSQL, MySQL, SQLite, MongoDB, etc.); domain models always use `id`

---

## Installation

```bash
npm install @joyb-works/nestjs-futkaey
```

Peer dependencies (install in your app):

```bash
npm install @nestjs/common @nestjs/core @nestjs/typeorm typeorm reflect-metadata
# For multi-tenant mode:
npm install nestjs-cls
# Optional, for CQRS:
npm install @nestjs/cqrs
# Only when you use a MongoDB (document) driver:
npm install mongodb
```

### Requirements

| Package | Version |
| --- | --- |
| Node.js | `^20.19.0`, `^22.13.0` or `>=24.11.0` (developed on 26) |
| NestJS (`@nestjs/common`, `@nestjs/core`, `@nestjs/cqrs`, `@nestjs/typeorm`) | `^12.0.0` |
| TypeORM | `>=1.1.0 <3` |
| nestjs-cls (multi-tenant modes) | `>=7.0.0 <9` |
| mongodb (document drivers only) | `^7.0.0` |
| TypeScript (building this package) | `~6.0` |
| PostgreSQL (dynamic entities) | 12 or newer (column sync reads `pg_attribute.attgenerated`) |

### Upgrading from 0.x to 1.0

- **TypeORM 1.x and NestJS 12 are required.** The package is CommonJS and loads the ESM-only NestJS 12 packages through
  `require(esm)`, which needs Node 20.19+ / 22.12+.
- **`repository.exist()` was removed.** TypeORM 1.0 renamed it; use `exists()`.
- **`ObjectId` is no longer re-exported by TypeORM**, so the repository API now accepts a structural `ObjectIdLike`
  (anything with `toHexString()`, such as the `ObjectId` class of the `mongodb` package). Import `ObjectId` from `mongodb`.
- **`mongodb` is an optional peer dependency.** Relational-only apps do not need it.
- **`RepositoryMixin` now has an explicit return type** (`RepositoryInstance`), which keeps its private members out of
  the published `.d.ts` files (TypeScript 6 rejects them).
- **Writes by id are now tenant-scoped.** In multi-tenant / custom-hierarchy mode, `update`, `delete`, `softDelete` and
  `restore` called with a primitive id (or id array) only touch rows of the current tenant; ids of other tenants are
  ignored (`affected: 0`). Before, a tenant could change or delete another tenant's row if it knew the id.
  A request with no tenant, or with the system id (a platform super admin), stays unscoped. An impersonating super admin
  sends the target tenant, so it is scoped to that tenant like any member.
- **Updates never move a row to another tenant.** Tenant fields are removed from update payloads.
- **Not guarded:** `save()` of an entity that already has an id, `remove()`, `increment()` and `decrement()` do not
  check the tenant. Load through the scoped repository first when the id comes from a client.
- **Regular mode records the signed-in user.** If `nestjs-cls` is installed, regular mode fills `createdBy` /
  `updatedBy` / `deletedBy` from the `x-user-id` header (configurable) instead of the system id. Tenant filtering stays
  off. Without `nestjs-cls` it falls back to the system id. With `forRootAsync`, import `ClsModule` yourself.
- **Behaviour changes inherited from TypeORM 1.x** that can affect repository calls:
  - `null` / `undefined` inside a `where` object now throws instead of being ignored. Use `IsNull()` to match NULL.
  - Non-nullable `ManyToOne` / owning `OneToOne` relations are joined with INNER JOIN.
  - `findByIds` / `findOneById` on TypeORM's own `Repository` are gone; this package keeps its own
    `findByIds()` / `findOneById()` on the repositories it builds.
- **`newId()` / `isDatabaseId()` follow `databaseType`.** With `databaseType` set on the module, `newId()` returns a
  native ObjectId only for `mongodb` and a UUID string for every other driver, even when the `mongodb` package is
  installed. Without `databaseType` the previous behaviour applies (ObjectId whenever `mongodb` is installed).
- **Request context no longer depends on middleware order.** `ContextMiddleware` opens a CLS context itself when
  `nestjs-cls` has not opened one yet, so tenant and user headers are never lost or rejected.
- **Dynamic entities changed** (see [Dynamic entities](#dynamic-entities)):
  - Reads no longer create MongoDB collections; with the default `readMissing: 'empty'` a read on a missing
    table/collection returns an empty result. Use `readMissing: 'throw'` for the old "fail on missing" behaviour on SQL.
  - Writes create the table/collection (`provision: 'lazy'`), now on SQL too. `init(id)` / `destroy(id)` work on SQL.
  - On boot, existing dynamic tables/collections are synced (`dynamic.syncOnBoot`, default `true`). Set it to
    `false` to opt out.
  - New: `isProvisioned(id)`, `syncSchema(id?)`, `SqlAuditableEntity`, `applyEntitySchemas()`, `ensureSchemas()`.
- **Ids and the system user id follow each repository's database.** A Postgres and a MongoDB repository in the same
  app now each get their own id format and system id. `getSystemUserId()` accepts an optional dialect, `isSystemId()`
  recognises the system id of either database, and `systemUserId` may be `{ relational, document }`.
- **New: `SnakeNamingStrategy`.** A drop-in replacement for the `typeorm-naming-strategies` package, which does not
  declare TypeORM 1.x support. It follows the same rules as that package, so existing table and column names are
  unchanged:

  ```ts
  import { SnakeNamingStrategy } from '@joyb-works/nestjs-futkaey';

  TypeOrmModule.forRoot({ type: 'postgres', url, namingStrategy: new SnakeNamingStrategy() });
  ```

---

## Quick Start

### 1. Configure the module

```typescript
import { Module } from '@nestjs/common';
import { NestjsFutkaeyModule, setModuleOptions } from '@joyb-works/nestjs-futkaey';
import { TypeOrmModule } from '@nestjs/typeorm';

// Configure tenancy before the app boots (e.g. in main.ts or a root module)
setModuleOptions({
  tenancy: {
    mode: 'multi-tenant',
    tenant: {
      fieldName: 'companyId',      // Your tenant field name
      headerName: 'x-company-id',  // HTTP header to read tenant from
    },
  },
  audit: {
    userIdHeader: 'x-user-id',
    correlationIdHeader: 'x-correlation-id',
    enableSoftDelete: true,
  },
});

@Module({
  imports: [
    NestjsFutkaeyModule.forRoot({
      databaseType: 'postgres', // picks default system-user `id` format; or set systemUserId explicitly
      tenancy: { mode: 'multi-tenant', tenant: { fieldName: 'companyId', headerName: 'x-company-id' } },
      audit: { userIdHeader: 'x-user-id' },
    }),
    TypeOrmModule.forRoot({ /* ... */ }),
  ],
})
export class AppModule {}
```

Domain models and repositories always use `id`. TypeORM entities map that to the driver’s primary key column (`id` for SQL, `_id` for document drivers). Set `databaseType` (or `systemUserId`) so audit/tenant fallbacks match your `id` format.

### 2. Tenant field names: `tenantId`, `companyId`, `customerId`

You can use **any** tenant field name. Examples:

| Use case               | `fieldName`  | `headerName`    |
|------------------------|--------------|-----------------|
| B2B SaaS (per company) | `companyId`  | `x-company-id`  |
| Multi-tenant platforms | `tenantId`   | `x-tenant-id`   |
| Customer-scoped data   | `customerId` | `x-customer-id` |
| Partner/white-label    | `partnerId`  | `x-partner-id`  |

Your entities declare the matching column:

```typescript
@Entity('orders')
@TenantAware()
export class OrderEntity extends AuditableEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() companyId: string;  // matches fieldName in config
  @Column() total: number;
}
```

### 3. Domain model (aggregate)

```typescript
import { BasicAggregateRoot, TenantAggregateRoot, AggregateProp, DomainAccess, newDatabaseId } from '@joyb-works/nestjs-futkaey';

// Non-tenant model (e.g. global lookup)
export class LookupModel extends BasicAggregateRoot {
  @AggregateProp() name!: string;
  @AggregateProp() code!: string;

  constructor(access: DomainAccess) {
    super(access);
  }

  create(payload: { name: string; code: string }) {
    this.access = DomainAccess.Create;
    this.id = newDatabaseId().toString();
    this.name = payload.name;
    this.code = payload.code;
    this.apply(new LookupCreatedEvent(this.id, this.context, payload));
    return this;
  }
}

// Tenant-scoped model (has companyId, tenantId, etc. from config)
export class OrderModel extends TenantAggregateRoot {
  @AggregateProp() total!: number;

  constructor(access: DomainAccess) {
    super(access);
  }

  create(payload: { total: number }) {
    this.access = DomainAccess.Create;
    this.id = newDatabaseId().toString();
    this.total = payload.total;
    this.apply(new OrderCreatedEvent(this.id, this.context, payload));
    return this;
  }
}
```

### 4. Repository

```typescript
import { RepositoryMixin } from '@joyb-works/nestjs-futkaey';
import { Injectable } from '@nestjs/common';
import { OrderEntity, OrderModel } from './domain';

const Base = RepositoryMixin(OrderEntity, OrderModel);

@Injectable()
export class OrderRepository extends Base {}
```

All `find`, `findOne`, `save`, `update` calls automatically filter by tenant and inject tenant/user context.

---

## Tenancy modes

### Regular (no tenancy)

```typescript
tenancy: { mode: 'regular' }
```

No tenant filtering. Use for single-tenant or non-multi-tenant apps.

### Multi-tenant (single level)

```typescript
tenancy: {
  mode: 'multi-tenant',
  tenant: {
    fieldName: 'companyId',
    headerName: 'x-company-id',
  },
}
```

One tenant field. HTTP requests must include `x-company-id` (or your header).

### Custom hierarchy (multiple levels)

```typescript
tenancy: {
  mode: 'custom-hierarchy',
  hierarchy: [
    { fieldName: 'tenantId', headerName: 'x-tenant-id' },
    { fieldName: 'companyId', headerName: 'x-company-id' },
    { fieldName: 'customerId', headerName: 'x-customer-id' },
  ],
}
```

Multiple context levels. Entities can declare any of these columns; Futkaey filters and injects them automatically.

### Custom hierarchy with required/optional levels

```typescript
tenancy: {
  mode: 'custom-hierarchy',
  hierarchy: [
    { fieldName: 'tenantId', headerName: 'x-tenant-id', required: true },
    { fieldName: 'companyId', headerName: 'x-company-id', required: true },
    { fieldName: 'customerId', headerName: 'x-customer-id', required: false },
  ],
}

// Entity can use any of these
@Entity('invoices')
@TenantAware()
export class InvoiceEntity extends AuditableEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() tenantId: string;
  @Column() companyId: string;
  @Column() customerId?: string;
  @Column() amount: number;
}
```

Headers are read in order. All levels are available in `context.tenantContext` for filtering and injection.

### Reading context programmatically

```typescript
import { getContextValue } from '@joyb-works/nestjs-futkaey';

const companyId = getContextValue('x-company-id');
const tenantId = getContextValue('x-tenant-id');
```

Use `getContextValue` when you need tenant/user values outside of repository or aggregate flows.

---

## DDD and infrastructure omission

In a typical DDD layering:

```text
┌──────────────────────────────────────────────────────────────┐
│  Presentation (Controllers, DTOs)                            │
├──────────────────────────────────────────────────────────────┤
│  Application (Commands, Queries, Handlers)                   │
├──────────────────────────────────────────────────────────────┤
│  Domain (Aggregates, Entities, Value Objects)                │
├──────────────────────────────────────────────────────────────┘
│  Infrastructure (Repositories, Persistence Adapters)  ← Futkaey drastically reduces this layer
└───────────────────────────────────────────────────────────────
```

With Futkaey:

- **Context propagation** — Tenant, user, correlation ID flow automatically via CLS
- **Tenant filtering** — Repositories add `WHERE tenantId = ?` (or equivalent) without you writing it
- **Entity ↔ Domain mapping** — `MarshallerMixin` handles TypeORM entities ↔ domain models
- **Audit fields** — `createdBy`, `updatedBy` set from request context

Your infrastructure becomes: declare the entity, declare the model, mix in the repository. No custom repository logic for tenancy or marshalling.

| Concern             | Without Futkaey                 | With Futkaey                  |
|---------------------|---------------------------------|-------------------------------|
| Request context     | Custom middleware + CLS         | Built-in `ContextMiddleware`  |
| Tenant filtering    | Manual `WHERE` in every query   | Automatic via `contextualize` |
| Audit fields        | Manual `createdBy`, `updatedBy` | Set from context on save      |
| Entity ↔ Domain map | Manual mapping in repositories  | `MarshallerMixin` handles it  |
| Tenant injection    | Manual before save              | Automatic on create/update    |

---

## Dynamic entities

For per-aggregate collections (e.g. one **cards** collection and a dynamic **transactions** collection per card):

```typescript
@Entity('cards')
@TenantAware()
export class CardEntity extends AuditableEntity {
  @PrimaryGeneratedColumn('uuid') id: string;
  @Column() companyId: string;
  @Column() lastFour: string;
  // ...
}

@DynamicEntity({
  collectionNameGenerator: (creditcardId) => `card_${creditcardId}_transactions`,
  idField: 'creditcardId',
})
export class TransactionEntity extends AuditableEntity {
  @Column() creditcardId: string;
  @Column() amount: number;
  @Column() merchant: string;
  // ...
}
```

Use `DynamicRepository` with the entity class and aggregate ID (e.g. `creditcardId`) to read/write. The collection name is computed at runtime (e.g. `card_<id>_transactions`).

### Provisioning (PostgreSQL, CockroachDB, MySQL/MariaDB and MongoDB)

Each instance gets its own table (SQL) or collection (Mongo). SQL tables are **cloned from the base table** that
TypeORM manages (`CREATE TABLE ... LIKE`), so the base table must exist (TypeORM `synchronize` or a migration).

```typescript
@DynamicEntity({
  baseName: 'lookup',              // clones are named lookup_<id>
  idField: 'orgKey',
  schema: 'app',                   // optional, relational only
  provision: 'lazy',               // 'lazy' (default) | 'eager' | 'manual'
  readMissing: 'empty',            // 'empty' (default) | 'throw'
  syncOnBoot: true,                // optional override of the module-wide setting
})
export class Lookup extends SqlAuditableEntity { /* ... */ }
```

| `provision` | Behaviour |
| ----------- | --------- |
| `lazy` | The table/collection is created right before the first **write**. Reads never create it. |
| `eager` | Created only by an explicit `await repo.init(id)`. Writes never create it. |
| `manual` | futkaey never creates, drops or alters it; `init`/`destroy`/`syncSchema` are rejected. |

`readMissing: 'empty'` makes reads on a missing table return `[]` / `null` / `0` / `false` (`findAndCount` returns
`{ data: [], total: 0 }`); `'throw'` lets the database raise its own error.

Lifecycle helpers on every dynamic repository: `init(id)`, `destroy(id)` (drops the table/collection),
`isProvisioned(id)` and `syncSchema(id?)`. Other SQL drivers (SQLite, ...) need `provision: 'manual'`.
Create schemas before the DataSource starts with `ensureSchemas(client, applyEntitySchemas())`.
Use `SqlAuditableEntity` instead of `AuditableEntity` on relational databases (explicit varchar audit columns).

### Schema sync: on and off

- **TypeORM `synchronize`** only manages the base tables. Dynamic clones are not in TypeORM's metadata, so it never
  touches them.
- **`dynamic: { syncOnBoot: true }` (default)**: on startup futkaey runs `syncSchema()`. On PostgreSQL it adds
  columns the base table has and a clone lacks (additive only: name and type, no defaults/constraints, never drops).
  On MongoDB it re-ensures the indexes of every existing collection. The result is logged.
- **Off**: existing clones keep their old shape. Reads still work, but writes that include a new column fail on SQL
  until you call `syncSchema()` or migrate. Newly created instances are always cloned from the current base table.
  Mongo indexes are ensured again on the first write of each process, so they self-heal.
- If the base table is missing when a clone is needed, `init`/the first write throws a clear error.

### Several databases in one app

`databaseType` is only the default. Ids follow the database each repository talks to: relational repositories use
UUID strings, MongoDB ones use ObjectIds, and the system user id is `00000000-0000-0000-0000-000000000000` vs
`000000000000000000000000` accordingly. Override with `systemUserId: '...'` or
`systemUserId: { relational: '...', document: '...' }`. A dynamic repository can target a named data source:
`DynamicRepositoryMixin(Entity, Model, { dataSourceName: 'analytics' })`.

---

## Samples

See the [`samples/`](./samples/) directory for full NestJS examples:

- **samples/01-basic** — Regular mode, single tenant
- **samples/02-multi-tenant** — Multi-tenant with `companyId`
- **samples/03-custom-hierarchy** — `tenantId` → `companyId` → `customerId`
- **samples/04-dynamic-entities** — Cards collection + per-card transactions (dynamic collections)

---

## API reference

| Export | Description |
| ------ | ----------- |
| `NestjsFutkaeyModule` | NestJS module |
| `BasicAggregateRoot` | Non-tenant aggregate root |
| `TenantAggregateRoot` | Tenant-scoped aggregate root |
| `AggregateProp` | Marks domain properties for marshalling |
| `RepositoryMixin` | Repository with tenant + marshalling |
| `AppRepository` | Repository interface type |
| `DynamicEntity` | Per-aggregate collection decorator |
| `DynamicRepository` | Repository for dynamic entities |
| `TenantAware` | Marks entity as tenant-aware |
| `setModuleOptions` | Set tenancy/audit config imperatively |
| `getContextValue` | Read value from CLS (e.g. tenant, user) |
| `DatabaseId` | Type for entity primary key / `id` column values |
| `newId` | Create a value for the driver’s `id` column |
| `getDefaultSystemUserId` | Default system-user id for a `databaseType` |

---

## Release process

Futkaey uses [standard-version](https://github.com/conventional-changelog/standard-version) and [Commitlint](https://commitlint.js.org/) for versioning and changelog.

### Conventional commits

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```text
<type>(<scope>): <subject>
```

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `perf`, `test`, `build`, `ci`, `chore`

Examples: `feat(repository): add findByIds`, `fix(aggregate): correct tenant context`

### Local release

```bash
npm run release        # Bump version, update CHANGELOG, create tag
npm run release:first  # First release (no previous tag)
```

### CI/CD

On merge to `main`: **CI** (`ci.yml`) runs lint/build/test; **Release** (`release-pr.yml`) runs `standard-version`, pushes tag, publishes to npm.

**Requirements:** Add `NPM_TOKEN` as repository secret for publishing. For the initial release (no tags yet), the workflow runs `standard-version --first-release` to create `v0.0.1`.

---

## License

MIT
