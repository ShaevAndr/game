import { worldMovementRules } from './movement';
import { worldSeed } from './random';
import type { WorldBlockDefinition, WorldCatalog, WorldCell, WorldSettings } from './types';

export const worldSiteKinds = ['hut', 'cave', 'mine', 'temple', 'bandit-camp', 'dungeon'] as const;
export type WorldSiteKind = typeof worldSiteKinds[number];

export const worldSites = {
  hut: { name: 'Заброшенная хижина', icon: '⌂', loot: [{ itemId: 'oak-wood', quantity: 5 }, { itemId: 'tree-resin', quantity: 2 }] },
  cave: { name: 'Пещера', icon: '◒', loot: [{ itemId: 'quartz', quantity: 2 }, { itemId: 'flint', quantity: 3 }] },
  mine: { name: 'Старая шахта', icon: '⚒', loot: [{ itemId: 'copper-ore', quantity: 5 }, { itemId: 'iron-ore', quantity: 3 }] },
  temple: { name: 'Руины храма', icon: '♜', loot: [{ itemId: 'quartz', quantity: 3 }, { itemId: 'healing-herb', quantity: 4 }] },
  'bandit-camp': { name: 'Лагерь разбойников', icon: '⚐', loot: [{ itemId: 'oak-wood', quantity: 4 }, { itemId: 'leather', quantity: 3 }] },
  dungeon: { name: 'Вход в подземелье', icon: '▣', loot: [{ itemId: 'quartz', quantity: 4 }, { itemId: 'copper-ore', quantity: 4 }] },
} as const;

export const closedTreasureBlock: WorldBlockDefinition = { id: 'treasure-chest', name: 'Сундук с сокровищами', color: '#936032' };
export const openTreasureBlock: WorldBlockDefinition = { id: 'treasure-chest-open', name: 'Открытый сундук', color: '#936032' };

export function eligibleWorldSites(catalog: WorldCatalog, settings: WorldSettings) {
  const { regionSize: size, blockSizeMeters: scale } = settings;
  const clearance = Math.ceil(worldMovementRules.heightMeters / scale);
  // Site templates include a traversable approach, four steps below ground and a roof above.
  if (Math.min(size.x, size.z) < 32 || size.y < 17 || clearance > 4 || scale > worldMovementRules.stepMeters
    || settings.maxGroundHeight > size.y - 6) return [];
  const solids = new Set(catalog.blocks.filter(block => !block.liquid).map(block => block.id));
  if (![closedTreasureBlock.id, openTreasureBlock.id, 'planks', 'masonry', 'copper-vein'].every(id => solids.has(id))) return [];
  return worldSiteKinds.filter(kind => worldSites[kind].loot.reduce((sum, item) => sum + item.quantity, 0) <= settings.cargoCapacity);
}

export function placeWorldSites(cells: WorldCell[], seed: number, catalog: WorldCatalog, settings: WorldSettings) {
  const kinds = eligibleWorldSites(catalog, settings).sort((a, b) => worldSeed(seed, `site-kind:${a}`) - worldSeed(seed, `site-kind:${b}`));
  if (!kinds.length) return;
  const start = { x: Math.floor(settings.mapWidth / 2), z: Math.floor(settings.mapDepth / 2) };
  const distance = (cell: WorldCell) => Math.abs(cell.x - start.x) + Math.abs(cell.z - start.z);
  const score = (cell: WorldCell) => worldSeed(seed, `site-cell:${cell.id}`);
  const candidates = cells.filter(cell => distance(cell) > 0).sort((a, b) => score(a) - score(b));
  const nearest = candidates.findIndex(cell => distance(cell) === 1);
  if (nearest > 0) candidates.unshift(...candidates.splice(nearest, 1));
  kinds.forEach((kind, index) => {
    const cell = candidates[index];
    if (cell) cell.site = kind;
  });
}
