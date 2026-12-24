import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { HomeBaseExpeditionLifecycleService } from './application/home-base-expedition-lifecycle.service';
import { HomeBaseExpeditionRepository } from './ports/home-base-expedition.repository';
import { PostgresHomeBaseExpeditionRepository } from './repositories/postgres-home-base-expedition.repository';

@Module({
  imports: [DatabaseModule],
  providers: [
    HomeBaseExpeditionLifecycleService,
    { provide: HomeBaseExpeditionRepository, useClass: PostgresHomeBaseExpeditionRepository },
  ],
  exports: [HomeBaseExpeditionLifecycleService, HomeBaseExpeditionRepository],
})
export class HomeBaseExpeditionLifecycleModule {}
