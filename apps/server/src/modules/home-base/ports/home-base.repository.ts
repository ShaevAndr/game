import type { HomeBaseState } from '@game/core';
import type { TransactionContext } from '../../../shared/application/unit-of-work';

export abstract class HomeBaseRepository {
  abstract get(characterId: string): Promise<HomeBaseState | undefined>;
  abstract lock(characterId: string, context: TransactionContext): Promise<HomeBaseState>;
  abstract save(characterId: string, state: HomeBaseState, context: TransactionContext): Promise<void>;
  abstract operation(characterId: string, operationId: string, context: TransactionContext): Promise<string | undefined>;
  abstract record(characterId: string, operationId: string, signature: string, context: TransactionContext): Promise<void>;
}
