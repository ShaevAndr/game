import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { MongoModule } from '../../infrastructure/mongo/mongo.module';
import { ContentModule } from '../content/content.module';
import { InventoryModule } from '../inventory/inventory.module';
import { PartiesModule } from '../parties/parties.module';
import { HomeBaseService } from './application/home-base.service';
import { HomeBaseExpeditionService } from './application/home-base-expedition.service';
import { HomeBaseExpeditionLifecycleModule } from './home-base-expedition-lifecycle.module';
import { HomeBaseController } from './http/home-base.controller';
import { HomeBaseExpeditionController } from './http/home-base-expedition.controller';
import { HomeBaseRepository } from './ports/home-base.repository';
import { PostgresHomeBaseRepository } from './repositories/postgres-home-base.repository';

import { HomeBaseCatalogRepository } from './ports/home-base-catalog.repository';
import { MongoHomeBaseCatalogRepository } from './repositories/mongo-home-base-catalog.repository';

@Module({
  imports: [DatabaseModule, MongoModule, ContentModule, InventoryModule, PartiesModule, HomeBaseExpeditionLifecycleModule],
  controllers: [HomeBaseController, HomeBaseExpeditionController],
  providers: [
    HomeBaseService,
    HomeBaseExpeditionService,
    { provide: HomeBaseRepository, useClass: PostgresHomeBaseRepository },
    { provide: HomeBaseCatalogRepository, useClass: MongoHomeBaseCatalogRepository },
  ],
})
export class HomeBaseModule {}
