import { Module } from '@nestjs/common';
import { DatabaseModule } from '../../infrastructure/database/database.module';
import { BattlesModule } from '../battles/battles.module';
import { CharactersModule } from '../characters/characters.module';
import { PartiesModule } from '../parties/parties.module';
import { WorldGatewayModule } from '../world-gateway/world-gateway.module';
import { WorldMapService } from './application/world-map.service';
import { WorldMapController } from './http/world-map.controller';
import { WorldMapRepository } from './ports/world-map.repository';
import { PostgresWorldMapRepository } from './repositories/postgres-world-map.repository';

@Module({
  imports: [DatabaseModule, BattlesModule, CharactersModule, PartiesModule, WorldGatewayModule],
  controllers: [WorldMapController],
  providers: [WorldMapService, { provide: WorldMapRepository, useClass: PostgresWorldMapRepository }],
})
export class WorldMapModule {}
