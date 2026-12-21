import type { WorldBlockDefinition, WorldPosition } from './types';

export const campfireBlock: WorldBlockDefinition = {
  id: 'campfire', name: 'Костёр', color: '#f48a3d', maxHp: 40,
  harvest: { resourceId: 'world-campfire', resourceType: 'tree', level: 1, allowedToolClassIds: ['axe'], drops: [{ itemId: 'flint', quantity: 1, chanceBps: 10000 }] },
};

export const campRecipes = [
  { id: 'roast-meat', station: campfireBlock.id, name: 'Жареное мясо', ingredients: [{ itemId: 'meat', quantity: 1 }],
    outputs: [{ itemId: 'roasted-meat', quantity: 1 }] },
  { id: 'fire-clay-flasks', station: campfireBlock.id, name: 'Обжечь фляги', ingredients: [{ itemId: 'river-clay', quantity: 3 }, { itemId: 'peat', quantity: 1 }],
    outputs: [{ itemId: 'clay-flask', quantity: 2 }] },
  { id: 'brew-camp-remedy', station: campfireBlock.id, name: 'Лечебный отвар', ingredients: [{ itemId: 'healing-herb', quantity: 2 }, { itemId: 'water-flask', quantity: 1 }],
    outputs: [{ itemId: 'potion', quantity: 1 }, { itemId: 'clay-flask', quantity: 1 }] },
];

export const supplyRecipes = [
  { id: 'eat-roast', name: 'Съесть жареное мясо', ingredients: [{ itemId: 'roasted-meat', quantity: 1 }], outputs: [],
    restores: { satiety: 45, hydration: 0, stamina: 20 }, mealHits: 8 },
  { id: 'drink-water', name: 'Выпить воду', ingredients: [{ itemId: 'water-flask', quantity: 1 }],
    outputs: [{ itemId: 'clay-flask', quantity: 1 }], restores: { satiety: 0, hydration: 60, stamina: 0 }, mealHits: 0 },
];

export interface WorldCondition {
  satiety: number;
  hydration: number;
  stamina: number;
  mealHits: number;
}
export const initialWorldCondition = (): WorldCondition => ({ satiety: 100, hydration: 100, stamina: 100, mealHits: 0 });

export function spendTravel(condition: WorldCondition, metres: number, jumps: number) {
  condition.satiety = Math.max(0, condition.satiety - metres * .5 - jumps);
  condition.hydration = Math.max(0, condition.hydration - metres * .8 - jumps * 2);
  condition.stamina = Math.max(0, condition.stamina - metres * .25 - jumps * 8);
}

export function effortForHit(condition: WorldCondition) {
  const tired = condition.stamina < 15 || condition.satiety < 15 || condition.hydration < 15;
  condition.satiety = Math.max(0, condition.satiety - 2);
  condition.hydration = Math.max(0, condition.hydration - 3);
  condition.stamina = Math.max(0, condition.stamina - (condition.mealHits ? 2 : 4));
  condition.mealHits = Math.max(0, condition.mealHits - 1);
  return tired ? .75 : 1;
}

export function applySupply(condition: WorldCondition, recipe: typeof supplyRecipes[number]) {
  const bumps = recipe.restores;
  if ((!bumps.satiety || condition.satiety >= 100) && (!bumps.hydration || condition.hydration >= 100)
    && (!bumps.stamina || condition.stamina >= 100) && recipe.mealHits <= condition.mealHits)
    throw new Error('В этом припасе пока нет необходимости');
  condition.satiety = Math.min(100, condition.satiety + bumps.satiety);
  condition.hydration = Math.min(100, condition.hydration + bumps.hydration);
  condition.stamina = Math.min(100, condition.stamina + bumps.stamina);
  condition.mealHits = Math.max(condition.mealHits, recipe.mealHits);
}

export function restAtCamp(condition: WorldCondition) {
  if (condition.stamina >= 100) throw new Error('Выносливость уже восстановлена');
  condition.stamina = 100;
}

export function travelledMetres(from: WorldPosition, to: WorldPosition, scale: number) {
  return Math.hypot(to.x - from.x, to.z - from.z) * scale;
}
