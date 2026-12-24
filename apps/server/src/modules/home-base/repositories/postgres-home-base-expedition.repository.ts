import { Inject, Injectable } from '@nestjs/common';
import type { HomeBaseExpeditionPoses } from '@game/core';
import { Database } from '../../../infrastructure/database/database.service';
import type { TransactionContext } from '../../../shared/application/unit-of-work';
import { HomeBaseExpeditionRepository, type ExpeditionLocation, type ExpeditionOperation, type ExpeditionSave } from '../ports/home-base-expedition.repository';

const columns = ['id', 'revision', 'owner_character_id as ownerCharacterId', 'active_party_id as partyId',
  'visit_id as visitId', 'season', 'poses', 'updated_at as updatedAt'] as const;

@Injectable()
export class PostgresHomeBaseExpeditionRepository extends HomeBaseExpeditionRepository {
  constructor(@Inject(Database) private readonly database: Database) { super(); }

  async active(partyId: string, context: TransactionContext) {
    const row = await this.database.session(context).selectFrom('home_base_group_locations').select(columns)
      .where('active_party_id', '=', partyId).forUpdate().executeTakeFirst();
    return row && { ...row, revision: Number(row.revision) };
  }

  async owned(characterId: string, context: TransactionContext) {
    return this.database.session(context).selectFrom('home_base_group_locations').select(['id', 'season', 'updated_at as updatedAt'])
      .where('owner_character_id', '=', characterId).where('active_party_id', 'is', null)
      .orderBy('updated_at', 'desc').orderBy('id').execute();
  }

  async lock(id: string, context: TransactionContext) {
    const row = await this.database.session(context).selectFrom('home_base_group_locations').select(columns)
      .select('data as state').where('id', '=', id).forUpdate().executeTakeFirst();
    return row && { ...row, revision: row.state.revision };
  }

  async create(save: ExpeditionSave, context: TransactionContext) {
    await this.database.session(context).insertInto('home_base_group_locations').values({
      id: save.id, owner_character_id: save.ownerCharacterId, active_party_id: save.partyId, visit_id: save.visitId,
      season: save.season, data: JSON.stringify(save.state), poses: JSON.stringify(save.poses), updated_at: save.updatedAt,
    }).executeTakeFirstOrThrow();
  }

  async setVisit(location: ExpeditionLocation, context: TransactionContext) {
    await this.database.session(context).updateTable('home_base_group_locations').set({
      owner_character_id: location.ownerCharacterId, active_party_id: location.partyId, visit_id: location.visitId,
      poses: JSON.stringify(location.poses), updated_at: location.updatedAt,
    }).where('id', '=', location.id).executeTakeFirstOrThrow();
  }

  async setPoses(id: string, poses: HomeBaseExpeditionPoses, context: TransactionContext) {
    await this.database.session(context).updateTable('home_base_group_locations').set({ poses: JSON.stringify(poses) })
      .where('id', '=', id).executeTakeFirstOrThrow();
  }

  async save(save: ExpeditionSave, context: TransactionContext) {
    await this.database.session(context).updateTable('home_base_group_locations').set({
      data: JSON.stringify(save.state), poses: JSON.stringify(save.poses), updated_at: save.updatedAt,
    }).where('id', '=', save.id).executeTakeFirstOrThrow();
  }

  async operation(characterId: string, operationId: string, context: TransactionContext) {
    return this.database.session(context).selectFrom('home_base_group_operations').select(['signature', 'visit_id as visitId', 'result'])
      .where('actor_id', '=', characterId).where('operation_id', '=', operationId).executeTakeFirst();
  }

  async record(characterId: string, operationId: string, operation: ExpeditionOperation, context: TransactionContext) {
    await this.database.session(context).insertInto('home_base_group_operations').values({
      actor_id: characterId, operation_id: operationId, signature: operation.signature, visit_id: operation.visitId,
      result: operation.result === null ? null : JSON.stringify(operation.result),
    }).executeTakeFirstOrThrow();
  }
}
