/* eslint-disable @typescript-eslint/no-explicit-any */
import { Column, CreateDateColumn, DeleteDateColumn, UpdateDateColumn } from 'typeorm';
import { IdEntity } from './id.entity';

/**
 * Adds audit trail fields to an entity.
 * Extends IdEntity with createdBy/At, updatedBy/At, deletedBy/At.
 *
 * Users extend this for non-tenant-aware entities.
 * For tenant-aware entities, extend this AND apply @TenantAware() decorator.
 */
export abstract class AuditableEntity extends IdEntity {
  @Column()
  public createdBy!: any;

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP(6)' })
  public createdAt!: Date;

  @Column()
  public updatedBy!: any;

  @UpdateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP(6)', onUpdate: 'CURRENT_TIMESTAMP(6)' })
  public updatedAt!: Date;

  @Column({ nullable: true })
  public deletedBy?: any | null;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  public deletedAt?: Date | null;
}

/**
 * Audit trail fields for relational databases. {@link AuditableEntity} declares its user columns without a type
 * (fine for MongoDB, unmappable on SQL); this one pins them to varchar so it works on PostgreSQL, MySQL, etc.
 * User ids are stored as strings (UUIDs, or whatever your auth layer issues).
 */
export abstract class SqlAuditableEntity extends IdEntity {
  @Column({ type: 'varchar', length: 64 })
  public createdBy!: string;

  @CreateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP(6)' })
  public createdAt!: Date;

  @Column({ type: 'varchar', length: 64 })
  public updatedBy!: string;

  @UpdateDateColumn({ type: 'timestamp', default: () => 'CURRENT_TIMESTAMP(6)' })
  public updatedAt!: Date;

  @Column({ type: 'varchar', length: 64, nullable: true })
  public deletedBy?: string | null;

  @DeleteDateColumn({ type: 'timestamp', nullable: true })
  public deletedAt?: Date | null;
}
