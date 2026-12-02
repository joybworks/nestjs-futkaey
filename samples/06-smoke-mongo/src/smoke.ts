/**
 * MongoDB smoke test for the PACKED @joyb-works/nestjs-futkaey tarball.
 *
 *   node dist/smoke.js
 *   MONGO_URI=mongodb://localhost:27017 node dist/smoke.js
 *
 * MONGO_URI must NOT contain a database path; the database `futkaey_smoke` is used and dropped at start.
 * Hard checks are limited to behaviour that is well defined; everything else is reported as OBSERVE.
 */
import 'reflect-metadata';
import {
  AggregateProp, AuditableEntity, BasicAggregateRoot, DomainAccess, DynamicEntity, DynamicRepositoryMixin,
  isMongoDriver, NestjsFutkaeyModule, newDatabaseId, RepositoryMixin, TenantAggregateRoot, TenantAware,
} from '@joyb-works/nestjs-futkaey';
import { Injectable, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MongoClient, ObjectId } from 'mongodb';
import { ClsService } from 'nestjs-cls';
import { Column, Entity, IsNull, ObjectIdColumn } from 'typeorm';
import { check, observe, report } from './harness';

const DB_NAME = 'futkaey_smoke';
const TENANT_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
const TENANT_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
const USER = 'cccccccccccccccccccccccc';

@Entity('smoke_cards')
@TenantAware()
class CardEntity extends AuditableEntity {
  @ObjectIdColumn({ name: '_id' }) id!: ObjectId;
  @Column() companyId!: ObjectId;
  @Column() lastFour!: string;
  @Column({ nullable: true }) nickname?: string | null;
}

class CardModel extends TenantAggregateRoot {
  @AggregateProp() lastFour!: string;
  @AggregateProp({ nullable: true }) nickname?: string | null;

  constructor(access: DomainAccess) {
    super(access);
  }

  create(payload: { lastFour: string }): this {
    this.access = DomainAccess.Create;
    this.id = newDatabaseId().toString();
    this.lastFour = payload.lastFour;
    return this;
  }
}

@Injectable()
class CardRepository extends RepositoryMixin(CardEntity, CardModel) { }

@DynamicEntity({ collectionNameGenerator: (cardId) => `smoke_card_${cardId}_transactions`, idField: 'creditcardId' })
class TransactionEntity extends AuditableEntity {
  @ObjectIdColumn({ name: '_id' }) id!: ObjectId;
  @Column() creditcardId!: ObjectId;
  @Column('double', { default: 0 }) amount!: number;
  @Column() merchant!: string;
}

class TransactionModel extends BasicAggregateRoot {
  @AggregateProp() creditcardId!: ObjectId;
  @AggregateProp() amount!: number;
  @AggregateProp() merchant!: string;

  constructor(access: DomainAccess) {
    super(access);
  }

  create(payload: { creditcardId: ObjectId; amount: number; merchant: string }): this {
    this.access = DomainAccess.Create;
    this.id = newDatabaseId().toString();
    this.creditcardId = payload.creditcardId;
    this.amount = payload.amount;
    this.merchant = payload.merchant;
    return this;
  }
}

@Injectable()
class TransactionRepository extends DynamicRepositoryMixin(TransactionEntity, TransactionModel) { }

async function main(): Promise<number> {
  const base = (process.env['MONGO_URI'] ?? 'mongodb://localhost:27017').replace(/\/+$/, '');
  if (new URL(base).pathname.replace(/\//g, '') !== '') throw new Error('MONGO_URI must not contain a database path');
  const url = `${base}/${DB_NAME}`;

  const raw = new MongoClient(url);
  await raw.connect();
  await raw.db(DB_NAME).dropDatabase();

  @Module({
    imports: [
      NestjsFutkaeyModule.forRoot({
        databaseType: 'mongodb',
        tenancy: { mode: 'multi-tenant', tenant: { fieldName: 'companyId', headerName: 'x-company-id' } },
        audit: { userIdHeader: 'x-user-id', correlationIdHeader: 'x-correlation-id', enableSoftDelete: true },
      }),
      TypeOrmModule.forRoot({ type: 'mongodb', url, synchronize: true, entities: [CardEntity, TransactionEntity] }),
      TypeOrmModule.forFeature([CardEntity, TransactionEntity]),
    ],
    providers: [CardRepository, TransactionRepository],
  })
  class SmokeModule { }

  const app = await NestFactory.createApplicationContext(SmokeModule, { logger: ['error', 'warn'] });
  try {
    const cls = app.get(ClsService);
    const cards = app.get(CardRepository);
    const txns = app.get(TransactionRepository);
    const as = <T>(tenant: string, fn: () => Promise<T>): Promise<T> => cls.run(async () => {
      cls.set('x-company-id', tenant);
      cls.set('x-user-id', USER);
      return fn();
    });
    const newCard = (lastFour: string) => new CardModel(DomainAccess.Create).create({ lastFour });

    await check('isMongoDriver(repository) detects the document driver', () => isMongoDriver(cards.repository) === true);

    // ---- create / tenant stamping / isolation
    const [a1, a2] = await as(TENANT_A, async () => [await cards.save(newCard('1111')), await cards.save(newCard('2222'))]);
    const [b1] = await as(TENANT_B, async () => [await cards.save(newCard('3333'))]);
    await check('save: returns ids', () => !!a1.id && !!a2.id && !!b1.id);
    await check('save: tenant A rows stamped with tenant A', () => String(a1.companyId) === TENANT_A);
    await check('save: tenant B row stamped with tenant B', () => String(b1.companyId) === TENANT_B);
    await check('findAndCount: tenant A sees 2', async () => (await as(TENANT_A, () => cards.findAndCount({}))).total === 2);
    await check('findAndCount: tenant B sees 1', async () => (await as(TENANT_B, () => cards.findAndCount({}))).total === 1);
    await check('findOneById(ObjectId): A sees own row', async () => String((await as(TENANT_A, () => cards.findOneById(new ObjectId(a1.id))))?.id) === a1.id);
    await check('findOneById(ObjectId): B cannot see A row', async () => (await as(TENANT_B, () => cards.findOneById(new ObjectId(a1.id)))) === null);
    await check('findByIds: A cannot pull B row', async () => (await as(TENANT_A, () => cards.findByIds([new ObjectId(a1.id), new ObjectId(b1.id)]))).length === 1);
    await check('count tenant scoped', async () => (await as(TENANT_A, () => cards.count({}))) === 2);
    await check('update by ObjectId (own tenant)', async () => {
      await as(TENANT_A, () => cards.update(new ObjectId(a1.id), Object.assign(new CardModel(DomainAccess.Update), { lastFour: '9999' })));
      return (await as(TENANT_A, () => cards.findOneById(new ObjectId(a1.id))))?.lastFour === '9999';
    });

    // ---- dynamic per-aggregate collections
    const c1 = new ObjectId(a1.id);
    const c2 = new ObjectId(a2.id);
    await as(TENANT_A, async () => {
      for (const amount of [1, 2, 3]) await txns.save(new TransactionModel(DomainAccess.Create).create({ creditcardId: c1, amount, merchant: 'm' }));
      await txns.save(new TransactionModel(DomainAccess.Create).create({ creditcardId: c2, amount: 9, merchant: 'm' }));
    });
    await check('dynamic: card 1 collection holds 3 transactions', async () => (await as<{ total: number }>(TENANT_A, () => txns.findAndCount({ where: { creditcardId: c1 } }))).total === 3);
    await check('dynamic: card 2 collection holds 1 transaction', async () => (await as<{ total: number }>(TENANT_A, () => txns.findAndCount({ where: { creditcardId: c2 } }))).total === 1);
    await check('dynamic: one physical collection per card', async () => {
      const names = (await raw.db(DB_NAME).listCollections().toArray()).map(c => c.name);
      return names.includes(`smoke_card_${a1.id}_transactions`) && names.includes(`smoke_card_${a2.id}_transactions`);
    });

    // ---- behaviour to judge by eye (not asserted)
    await observe('find IsNull() on nickname', async () => (await as(TENANT_A, () => cards.findBy({ nickname: IsNull() }))).length);
    await observe('findOneById with a plain hex STRING id', async () => (await as(TENANT_A, () => cards.findOneById(a1.id)))?.id ?? null);
    await observe('exists / existsBy', async () => ({
      exists: await as(TENANT_A, () => cards.exists({ where: { lastFour: '9999' } })),
      existsBy: await as(TENANT_A, () => cards.existsBy({ lastFour: 'nope' })),
    }));
    await observe('softDelete then findOneById (is the row hidden on Mongo?)', async () => {
      await as(TENANT_A, () => cards.softDelete(new ObjectId(a2.id), new CardModel(DomainAccess.Delete)));
      return { visibleAfterSoftDelete: (await as(TENANT_A, () => cards.findOneById(new ObjectId(a2.id)))) !== null };
    });
    await observe('restore then findOneById', async () => {
      await as(TENANT_A, () => cards.restore(new ObjectId(a2.id), new CardModel(DomainAccess.Update)));
      return { visibleAfterRestore: (await as(TENANT_A, () => cards.findOneById(new ObjectId(a2.id)))) !== null };
    });
    await observe('delete by where { id: ObjectId } removes one row', async () => {
      await as(TENANT_B, () => cards.delete({ id: new ObjectId(b1.id) }));
      return { tenantBCountAfter: await as(TENANT_B, () => cards.count({})) };
    });
    await observe('where { nickname: undefined } (1.x default: throw)', () => as(TENANT_A, () => cards.findOneBy({ nickname: undefined })));
    await observe('where { nickname: null } (1.x default: throw)', () => as(TENANT_A, () => cards.findOneBy({ nickname: null as unknown as undefined })));
    await observe('[pre-existing] tenant B update of tenant A row by primitive id', async () => {
      const before = (await as(TENANT_A, () => cards.findOneById(new ObjectId(a1.id))))?.lastFour;
      await as(TENANT_B, () => cards.update(new ObjectId(a1.id), Object.assign(new CardModel(DomainAccess.Update), { lastFour: '0000' })));
      const after = (await as(TENANT_A, () => cards.findOneById(new ObjectId(a1.id))))?.lastFour;
      return { before, after, crossTenantWriteBlocked: before === after };
    });
  } finally {
    await app.close();
    await raw.close();
  }
  return report('futkaey MongoDB smoke');
}

main().then(fails => process.exit(fails === 0 ? 0 : 1)).catch(err => { console.error(err); process.exit(2); });
