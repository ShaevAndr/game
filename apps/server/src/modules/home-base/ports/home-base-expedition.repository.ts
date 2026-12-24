import type { HomeBaseExpeditionPoses, HomeBaseSeason, InventoryResult, SeasonalHomeBase } from '@game/core';
import type { TransactionContext } from '../../../shared/application/unit-of-work';

export interface ExpeditionLocation {
  id: string;
  ownerCharacterId: string;
  partyId: string | null;
  visitId: string | null;
  season: HomeBaseSeason;
  poses: HomeBaseExpeditionPoses;
  updatedAt: Date;
  revision: number;
}

export interface ExpeditionSave extends ExpeditionLocation { state: SeasonalHomeBase }
export interface ExpeditionOperation { signature: string; visitId: string; result: InventoryResult | null }

export abstract class HomeBaseExpeditionRepository {
  abstract active(partyId: string, context: TransactionContext): Promise<ExpeditionLocation | undefined>;
  abstract owned(characterId: string, context: TransactionContext): Promise<Pick<ExpeditionLocation, 'id' | 'season' | 'updatedAt'>[]>;
  abstract lock(id: string, context: TransactionContext): Promise<ExpeditionSave | undefined>;
  abstract create(save: ExpeditionSave, context: TransactionContext): Promise<void>;
  abstract setVisit(location: ExpeditionLocation, context: TransactionContext): Promise<void>;
  abstract setPoses(id: string, poses: HomeBaseExpeditionPoses, context: TransactionContext): Promise<void>;
  abstract save(save: ExpeditionSave, context: TransactionContext): Promise<void>;
  abstract operation(characterId: string, operationId: string, context: TransactionContext): Promise<ExpeditionOperation | undefined>;
  abstract record(characterId: string, operationId: string, operation: ExpeditionOperation, context: TransactionContext): Promise<void>;
}
