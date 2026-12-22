import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { ContentModule } from '../content/content.module';
import { InventoryModule } from '../inventory/inventory.module';
import { HomeBaseService } from './application/home-base.service';
import { HomeBaseController } from './http/home-base.controller';
import { HomeBaseRepository } from './ports/home-base.repository';
import { PostgresHomeBaseRepository } from './repositories/postgres-home-base.repository';

@Module({
  imports: [DatabaseModule, ContentModule, InventoryModule],
  controllers: [HomeBaseController],
  providers: [HomeBaseService, { provide: HomeBaseRepository, useClass: PostgresHomeBaseRepository }],
})
export class HomeBaseModule {}
