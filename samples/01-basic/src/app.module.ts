import {
  NestjsFutkaeyModule,
} from '@joyb-works/nestjs-futkaey';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { LookupModule } from './lookup/lookup.module';

@Module({
  imports: [
    NestjsFutkaeyModule.forRoot({
      databaseType: 'sqlite',
      tenancy: { mode: 'regular' },
      audit: {
        userIdHeader: 'x-user-id',
        correlationIdHeader: 'x-correlation-id',
        enableSoftDelete: true,
      },
    }),
    TypeOrmModule.forRoot({
      type: 'better-sqlite3',
      database: ':memory:',
      synchronize: true,
      logging: false,
      entities: [__dirname + '/**/*.entity{.ts,.js}'],
    }),
    LookupModule,
  ],
})
export class AppModule { }
