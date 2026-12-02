/**
 * SQL smoke test for the PACKED @joyb-works/nestjs-futkaey tarball.
 *
 *   node dist/smoke.js sqlite
 *   PG_URI=postgresql://user:pass@localhost:5432 node dist/smoke.js postgres
 *
 * PG_URI without a database path -> the database `futkaey_smoke` is created if missing.
 * The schema is dropped at start, but only for sqlite, a database named `futkaey_smoke*`,
 * or when SMOKE_ALLOW_DROP=1 is set. Nothing else is ever dropped.
 */
import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import {
  AggregateProp, DomainAccess, IdEntity, isMongoDriver, NestjsFutkaeyModule, RepositoryMixin, TenantAggregateRoot,
  TenantAware,
} from '@joyb-works/nestjs-futkaey';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ClsService } from 'nestjs-cls';
import { Client } from 'pg';
import {
  Column, CreateDateColumn, DataSourceOptions, DeleteDateColumn, Entity, IsNull, PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { check, observe, report } from './harness';

type Driver = 'sqlite' | 'postgres';
const driver = (process.argv[2] ?? process.env['DB'] ?? 'sqlite') as Driver;
if (driver !== 'sqlite' && driver !== 'postgres') throw new Error(`Unknown driver "${driver}" (sqlite | postgres)`);

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const USER = '99999999-9999-4999-8999-999999999999';

/**
 * Audit columns are declared explicitly (as a relational app would). The package's `AuditableEntity` types its
 * audit columns as `any`, which TypeORM can only map on document drivers.
 */
abstract class SmokeBaseEntity extends IdEntity {
  @Column({ type: 'varchar' }) createdBy!: string;
  @CreateDateColumn() createdAt!: Date;
  @Column({ type: 'varchar' }) updatedBy!: string;
  @UpdateDateColumn() updatedAt!: Date;
  @Column({ type: 'varchar', nullable: true }) deletedBy?: string | null;
  @DeleteDateColumn() deletedAt?: Date | null;
}

@Entity('smoke_orders')
@TenantAware()
class OrderEntity extends SmokeBaseEntity {
  @PrimaryGeneratedColumn('uuid') id!: string;
  @Column({ type: 'varchar' }) companyId!: string;
  @Column({ type: 'real', default: 0 }) total!: number;
  @Column({ type: 'varchar', nullable: true }) note?: string | null;
}

class OrderModel extends TenantAggregateRoot {
  @AggregateProp() total!: number;
  @AggregateProp({ nullable: true }) note?: string | null;

  constructor(access: DomainAccess) {
    super(access);
  }

  create(payload: { total: number; note?: string | null }): this {
    this.access = DomainAccess.Create;
    this.id = randomUUID();
    this.total = payload.total;
    if (payload.note !== undefined) this.note = payload.note;
    return this;
  }
}

@Injectable()
class OrderRepository extends RepositoryMixin(OrderEntity, OrderModel) { }

async function resolveDataSource(): Promise<DataSourceOptions> {
  if (driver === 'sqlite') {
    return { type: 'better-sqlite3', database: ':memory:', synchronize: true, entities: [OrderEntity] };
  }
  const raw = process.env['PG_URI'];
  if (!raw) throw new Error('PG_URI is required for postgres, e.g. postgresql://user:pass@localhost:5432');
  const url = new URL(raw);
  let dbName = url.pathname.replace(/^\//, '');
  if (!dbName) {
    dbName = 'futkaey_smoke';
    const admin = new Client({ connectionString: raw.replace(/\/?$/, '/postgres') });
    await admin.connect();
    const found = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [dbName]);
    if (found.rowCount === 0) await admin.query(`CREATE DATABASE ${dbName}`);
    await admin.end();
    url.pathname = `/${dbName}`;
  }
  const mayDrop = dbName.startsWith('futkaey_smoke') || process.env['SMOKE_ALLOW_DROP'] === '1';
  if (!mayDrop) {
    throw new Error(`Refusing to drop schema of database "${dbName}". Use a futkaey_smoke* database or SMOKE_ALLOW_DROP=1.`);
  }
  return {
    type: 'postgres', url: url.toString(), synchronize: true, dropSchema: true, entities: [OrderEntity],
    extra: { max: Number(process.env['PG_POOL_MAX'] ?? 10) },
    uuidExtension: (process.env['PG_UUID_EXTENSION'] as 'pgcrypto' | 'uuid-ossp' | undefined) ?? 'uuid-ossp',
  };
}

async function main(): Promise<number> {
  const dsOptions = await resolveDataSource();

  @Module({
    imports: [
      NestjsFutkaeyModule.forRoot({
        databaseType: driver,
        tenancy: { mode: 'multi-tenant', tenant: { fieldName: 'companyId', headerName: 'x-company-id' } },
        audit: { userIdHeader: 'x-user-id', correlationIdHeader: 'x-correlation-id', enableSoftDelete: true },
      }),
      TypeOrmModule.forRoot(dsOptions),
      TypeOrmModule.forFeature([OrderEntity]),
    ],
    providers: [OrderRepository],
  })
  class SmokeModule { }

  const app = await NestFactory.createApplicationContext(SmokeModule, { logger: ['error', 'warn'] });
  try {
    const cls = app.get(ClsService);
    const repo = app.get(OrderRepository);
    const as = <T>(tenant: string, fn: () => Promise<T>): Promise<T> => cls.run(async () => {
      cls.set('x-company-id', tenant);
      cls.set('x-user-id', USER);
      return fn();
    });
    const newOrder = (total: number, note?: string | null) => new OrderModel(DomainAccess.Create).create({ total, note });

    await check('isMongoDriver(repository) is false on a relational driver', () => isMongoDriver(repo.repository) === false);

    // ---- create / tenant stamping
    const [a1, a2] = await as(TENANT_A, async () => [await repo.save(newOrder(10)), await repo.save(newOrder(20, 'hello'))]);
    const [b1] = await as(TENANT_B, async () => [await repo.save(newOrder(30))]);
    await check('save: returns ids', () => !!a1.id && !!a2.id && !!b1.id);
    await check('save: tenant A rows stamped with tenant A', () => a1.companyId === TENANT_A && a2.companyId === TENANT_A);
    await check('save: tenant B row stamped with tenant B', () => b1.companyId === TENANT_B);
    await check('save: audit createdBy = acting user', () => a1.createdBy === USER);

    // ---- reads are tenant scoped
    await check('findAndCount: tenant A sees 2', async () => (await as(TENANT_A, () => repo.findAndCount({}))).total === 2);
    await check('findAndCount: tenant B sees 1', async () => (await as(TENANT_B, () => repo.findAndCount({}))).total === 1);
    await check('findOneBy(id): A sees own row', async () => (await as(TENANT_A, () => repo.findOneBy({ id: a1.id })))?.id === a1.id);
    await check('findOneBy(id): B cannot see A row', async () => (await as(TENANT_B, () => repo.findOneBy({ id: a1.id }))) === null);
    await check('findOneById: A sees own row', async () => (await as(TENANT_A, () => repo.findOneById(a1.id)))?.id === a1.id);
    await check('findOneById: B cannot see A row', async () => (await as(TENANT_B, () => repo.findOneById(a1.id))) === null);
    await check('findByIds: A gets both own rows', async () => (await as(TENANT_A, () => repo.findByIds([a1.id, a2.id]))).length === 2);
    await check('findByIds: A cannot pull B row', async () => (await as(TENANT_A, () => repo.findByIds([a1.id, b1.id]))).length === 1);
    await check('count / countBy tenant scoped', async () => (await as(TENANT_A, () => repo.count({}))) === 2 && (await as(TENANT_A, () => repo.countBy({ total: 10 }))) === 1);
    await check('exists / existsBy', async () => (await as(TENANT_A, () => repo.exists({ where: { total: 10 } }))) === true && (await as(TENANT_A, () => repo.existsBy({ total: 999 }))) === false);
    await check('find with FindOperator IsNull()', async () => (await as(TENANT_A, () => repo.findBy({ note: IsNull() }))).length === 1);

    // ---- update / soft delete / restore / upsert / delete
    await check('update by id (own tenant)', async () => {
      await as(TENANT_A, () => repo.update(a1.id, Object.assign(new OrderModel(DomainAccess.Update), { total: 99 })));
      return (await as(TENANT_A, () => repo.findOneById(a1.id)))?.total === 99;
    });
    await check('softDelete hides the row', async () => {
      await as(TENANT_A, () => repo.softDelete(a2.id, new OrderModel(DomainAccess.Delete)));
      return (await as(TENANT_A, () => repo.findOneById(a2.id))) === null;
    });
    await check('softDelete stamps deletedBy', async () => {
      const raw = await as(TENANT_A, () => repo.findOne({ where: { id: a2.id }, withDeleted: true }));
      return raw?.deletedBy === USER;
    });
    await check('restore brings the row back', async () => {
      await as(TENANT_A, () => repo.restore(a2.id, new OrderModel(DomainAccess.Update)));
      return (await as(TENANT_A, () => repo.findOneById(a2.id)))?.id === a2.id;
    });
    await check('upsert updates existing row', async () => {
      await as(TENANT_A, () => repo.upsert([Object.assign(new OrderModel(DomainAccess.Create), { id: a1.id, total: 5 })], ['id']));
      return (await as(TENANT_A, () => repo.findOneById(a1.id)))?.total === 5;
    });
    await check('delete by where removes own rows only', async () => {
      await as(TENANT_B, () => repo.delete({ id: b1.id }));
      return (await as(TENANT_B, () => repo.count({}))) === 0 && (await as(TENANT_A, () => repo.count({}))) === 2;
    });

    // ---- behaviours that changed in TypeORM 1.x or that deserve a human decision
    await observe('where { note: undefined } (1.x throws by default)', () => as(TENANT_A, () => repo.findOneBy({ note: undefined })));
    await observe('where { note: null } (1.x throws by default)', () => as(TENANT_A, () => repo.findOneBy({ note: null as unknown as undefined })));
    await observe('[pre-existing] tenant B update of tenant A row by primitive id', async () => {
      const before = (await as(TENANT_A, () => repo.findOneById(a1.id)))?.total;
      await as(TENANT_B, () => repo.update(a1.id, Object.assign(new OrderModel(DomainAccess.Update), { total: 123 })));
      const after = (await as(TENANT_A, () => repo.findOneById(a1.id)))?.total;
      return { before, after, crossTenantWriteBlocked: before === after };
    });
    await observe('[pre-existing] tenant B delete of tenant A row by primitive id', async () => {
      await as(TENANT_B, () => repo.delete(a2.id));
      return { rowStillThere: (await as(TENANT_A, () => repo.findOneById(a2.id))) !== null };
    });
  } finally {
    await app.close();
  }
  return report(`futkaey SQL smoke (${driver})`);
}

main().then(fails => process.exit(fails === 0 ? 0 : 1)).catch(err => { console.error(err); process.exit(2); });
