# NestJS Futkaey Samples

This directory contains sample NestJS applications demonstrating Futkaey usage.

| Sample                                       | Description                                               |
|----------------------------------------------|-----------------------------------------------------------|
| [01-basic](./01-basic)                       | Regular mode — no tenancy, single-tenant app              |
| [02-multi-tenant](./02-multi-tenant)         | Multi-tenant with `companyId`                             |
| [03-custom-hierarchy](./03-custom-hierarchy) | Custom hierarchy: `tenantId` → `companyId` → `customerId` |
| [04-dynamic-entities](./04-dynamic-entities) | Dynamic entities for per-aggregate collections            |
| [05-smoke-sql](./05-smoke-sql)               | Automated check of the packed tarball on SQLite / PostgreSQL |
| [06-smoke-mongo](./06-smoke-mongo)           | Automated check of the packed tarball on MongoDB          |

## Running a sample

Each sample is a standalone NestJS app. Install and run:

```bash
cd samples/01-basic   # or 02-multi-tenant, 03-custom-hierarchy, 04-dynamic-entities
npm install
npm run start:dev
```

- **01-basic**, **02-multi-tenant**, **03-custom-hierarchy** use SQLite (in-memory, `better-sqlite3`); no extra setup.
- **04-dynamic-entities** uses MongoDB; ensure MongoDB is running locally or set `MONGO_URI`.

## Shared concepts

All samples illustrate:

- **Module configuration** — `NestjsFutkaeyModule.forRoot(...)` with tenancy and audit
- **Domain models** — `BasicAggregateRoot` or `TenantAggregateRoot` with `@AggregateProp`
- **Repositories** — `RepositoryMixin(Entity, Model)` for automatic tenant handling
- **Controllers** — Passing headers (`x-company-id`, `x-tenant-id`, etc.) for context

See the main [README](../README.md) for concepts, tenancy, and deeper explanation.

## Smoke tests for a packed build

`05-smoke-sql` and `06-smoke-mongo` are not demo apps: they install the **packed tarball** (never a symlink), run a
battery of repository operations across two tenants, and print PASS / FAIL (hard checks) and OBSERVE (behaviour to
judge by eye). See [`scripts/README.md`](../scripts/README.md) for the one-command way to run them.
