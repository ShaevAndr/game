import type { HomeBaseBlockGroup, HomeBaseSeason, HomeBaseState, HomeBaseTerrain } from '@game/core';
import type { TransactionContext } from '../../../shared/application/unit-of-work';

export interface SeasonalHomeBase extends HomeBaseState {
  terrain: HomeBaseTerrain;
  blockGroups: HomeBaseBlockGroup[];
}

export interface HomeBaseRecord extends HomeBaseState {
  seasons?: Partial<Record<HomeBaseSeason, SeasonalHomeBase>>;
}

export abstract class HomeBaseRepository {
  abstract get(characterId: string): Promise<HomeBaseRecord | undefined>;
  abstract lock(characterId: string, context: TransactionContext): Promise<HomeBaseRecord>;
  abstract save(characterId: string, state: HomeBaseRecord, context: TransactionContext): Promise<void>;
  abstract operation(characterId: string, operationId: string, context: TransactionContext): Promise<string | undefined>;
  abstract record(characterId: string, operationId: string, signature: string, context: TransactionContext): Promise<void>;
}
