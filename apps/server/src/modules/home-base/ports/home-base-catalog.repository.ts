import type { HomeBaseBlockDefinition, HomeBaseBlockGroup } from '@game/core';

export abstract class HomeBaseCatalogRepository {
  abstract get(): Promise<{ blocks: HomeBaseBlockDefinition[]; groups: HomeBaseBlockGroup[] }>;
}
