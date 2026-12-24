import { InventoryResult, InventoryState, ItemInstance, ItemStack, Item } from '@game/core';
import { TransactionContext } from '../../../shared/application/unit-of-work';

export abstract class InventoryRepository {
  abstract ensurePrimary(ownerId: string, initial: ItemStack[], limits: Record<string, number>, context: TransactionContext, definitions?: Item[]): Promise<void>;
  abstract load(ownerId: string, context: TransactionContext): Promise<InventoryState>;
  abstract instance(id: string, context?: TransactionContext): Promise<ItemInstance | undefined>;
  abstract inventoryOwner(id: string, context?: TransactionContext): Promise<string | undefined>;
  abstract save(states: InventoryState[], context: TransactionContext): Promise<void>;
  abstract deleteEmptyContainer(ownerId: string, inventoryId: string, context: TransactionContext): Promise<boolean>;
  abstract saveGroundItem(id: string, item: ItemInstance, expiresAt: number, context: TransactionContext): Promise<void>;
  abstract takeGroundItem(ownerId: string, id: string, now: number, context: TransactionContext): Promise<ItemInstance | undefined>;
  abstract deleteExpiredGroundItems(ownerId: string, now: number, context: TransactionContext): Promise<void>;
  abstract insertLocationChest(locationId: string, chestId: string, state: InventoryState, context: TransactionContext): Promise<void>;
  abstract lockLocationChest(locationId: string, chestId: string, context: TransactionContext): Promise<InventoryState | undefined>;
  abstract saveLocationChest(locationId: string, chestId: string, state: InventoryState, context: TransactionContext): Promise<void>;
  abstract deleteLocationChest(locationId: string, chestId: string, context: TransactionContext): Promise<void>;
  abstract claimOperation(id: string, signature: string, context: TransactionContext): Promise<{ signature: string; result: InventoryResult | null }>;
  abstract finishOperation(id: string, result: InventoryResult, context: TransactionContext): Promise<void>;
}
