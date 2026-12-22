import { torchBlock } from './daylight';
import { populateRegion, advanceMonsters, worldMonsterStepMs } from './monsters';
import { applyWorldMovement, createWorldMotion, findWorldEntry, worldRegionSolid, worldBodyCollides, worldBodyIntersects, worldBodyGrounded, worldBlockVisible, worldSpawnPosition } from './movement';
import { applySupply, campfireBlock, campRecipes, effortForHit, initialWorldCondition, restAtCamp, spendTravel, supplyRecipes } from './camp';
import { validateWorldRecipePermit, waterFillingRecipe, worldBuildingRecipes } from './building';
import type { ItemDefinition } from '../items';
import type { GatheringLoot } from '../gathering/types';
import { gatheringLevel } from '../gathering/rules';
import { runGatheringMinigame, type GatheringMinigameContext } from '../gathering/minigame';
import { validateWorldCatalog, worldCommandSchema, worldSettingsSchema, type WorldCommand } from './config';
import { generateWorldMap, generateWorldRegion } from './generation';
import { nextWorldRandom, worldSeed } from './random';
import { insideRegion, isWorldLiquid, sameVoxel, voxelNeighbors, worldBlockAt, worldBlockHealth, worldVoxelSolid, writeWorldBlock } from './voxels';
import { closedTreasureBlock, openTreasureBlock, worldSites } from './sites';
import type { VoxelWorld, WorldActor, WorldCatalog, WorldGatherer, WorldOutcome, WorldSettings, WorldTool, WorldRecipePermit } from './types';

export function createVoxelWorld(input: {
  id: string; partyId: string; seed: number; dayStartedAt?: number; catalog: WorldCatalog; settings: WorldSettings; items: ItemDefinition[];
  destination?: VoxelWorld['destination'];
  /** Load the participants' persistent gathering XP before creating the expedition. */
  gatherers?: Omit<WorldGatherer, 'cargo'>[];
}): VoxelWorld {
  if (!Number.isInteger(input.seed) || input.seed < 0 || input.seed > 0xffffffff) throw new Error('Некорректное зерно мира');
  if (!input.id || !input.partyId) throw new Error('Нужны ID мира и группы');
  const settings = worldSettingsSchema.parse(input.settings);
  const catalog = validateWorldCatalog(input.catalog, settings, input.items);
  const gatherers = input.gatherers ?? [];
  if (new Set(gatherers.map(entry => entry.characterId)).size !== gatherers.length
    || gatherers.some(entry => !Number.isSafeInteger(entry.xp) || entry.xp < 0 || !entry.playerId || !entry.characterId)) throw new Error('Некорректный прогресс собирателей');
  return {
    id: input.id, partyId: input.partyId, seed: input.seed, generatorRevision: 1,
    ...(input.dayStartedAt !== undefined ? { dayStartedAt: input.dayStartedAt } : {}),
    ...(input.destination ? { destination: { ...input.destination } } : {}),
    rngState: worldSeed(input.seed, `loot:${input.id}`), revision: 0, status: 'active', settings, catalog,
    map: generateWorldMap(input.seed, catalog, settings), regions: [],
    location: { cellId: `${Math.floor(settings.mapWidth / 2)}:${Math.floor(settings.mapDepth / 2)}`, position: null },
    gatherers: gatherers.map(entry => ({ ...entry, cargo: [] })),
  };
}

function actorGatherer(state: VoxelWorld, actor: WorldActor) {
  const gatherer = state.gatherers.find(entry => entry.characterId === actor.characterId);
  if (!gatherer) throw new Error('Прогресс собирателя не загружен');
  if (gatherer.playerId !== actor.playerId) throw new Error('Владелец груза не совпадает');
  return gatherer;
}

function checkCargoCapacity(state: VoxelWorld, gatherer: WorldGatherer, quantity: number) {
  if (gatherer.cargo.reduce((sum, item) => sum + item.quantity, 0) + quantity > state.settings.cargoCapacity)
    throw new Error('Недостаточно места в грузе');
}

function addWorldLoot(cargo: GatheringLoot[], loot: GatheringLoot) {
  const stack = cargo.find(entry => entry.itemId === loot.itemId);
  if (stack) stack.quantity += loot.quantity;
  else cargo.push({ ...loot });
}

/** Pure command transition. The application must check current authorization and replay
 * receipts before calling this, then commit state, XP, receipt and manifests atomically.
 */
export function applyWorldCommand(input: VoxelWorld, rawCommand: WorldCommand, actor: WorldActor, tool?: WorldTool,
  minigame: (context: GatheringMinigameContext) => boolean = runGatheringMinigame, recipePermit?: WorldRecipePermit, movement?: { usedAt: number },
): { state: VoxelWorld; outcome: WorldOutcome } {
  const command = worldCommandSchema.parse(rawCommand);
  if (actor.partyId !== input.partyId || !actor.playerId || !actor.characterId || !actor.membershipId) throw new Error('Нет доступа к миру группы');
  if (input.status !== 'active' || !input.location) throw new Error('Экспедиция закрыта');
  if (input.generatorRevision !== 1) throw new Error('Неизвестная ревизия генератора');
  if (command.expectedRevision !== input.revision) throw new Error('Конфликт ревизии мира');
  if (input.revision >= Number.MAX_SAFE_INTEGER) throw new Error('Исчерпана ревизия мира');
  const { action } = command;
  if (action.type !== 'harvest' && action.type !== 'build' && action.type !== 'fill' && action.type !== 'camp'
    && action.type !== 'supply' && action.type !== 'rest' && action.type !== 'open-treasure' && action.type !== 'collect' && !actor.isLeader)
    throw new Error('Перемещением и завершением экспедиции управляет лидер');
  const state = structuredClone(input);
  const location = state.location!;
  const condition = () => ((location.conditions ??= {})[actor.characterId] ??= initialWorldCondition());
  const outcome: WorldOutcome = { type: action.type, success: true, loot: [], xpGained: 0, rolls: [], manifests: [] };
  if (action.type === 'collect') {
    const gatherer = state.gatherers.find(entry => entry.characterId === actor.characterId && entry.playerId === actor.playerId);
    if (!gatherer) throw new Error('Прогресс собирателя не загружен');
    if (gatherer.cargo.length) {
      outcome.manifests = [{ id: `${state.id}:${actor.characterId}:${state.revision + 1}`, worldId: state.id,
        playerId: actor.playerId, characterId: actor.characterId, cargo: structuredClone(gatherer.cargo) }];
      gatherer.cargo = [];
    }
  } else if (action.type === 'close') {
    outcome.manifests = state.gatherers.filter(entry => entry.cargo.length).map(entry => ({
      id: `${state.id}:${entry.characterId}:${state.revision + 1}`, worldId: state.id, playerId: entry.playerId,
      characterId: entry.characterId, cargo: structuredClone(entry.cargo),
    }));
    for (const entry of state.gatherers) entry.cargo = [];
    state.map = []; state.regions = []; state.location = null; state.status = 'closed';
  } else if (action.type === 'travel') {
    if (location.position) throw new Error('Сначала выйдите на макрокарту');
    const current = state.map.find(cell => cell.id === location.cellId)!;
    const target = state.map.find(cell => cell.id === action.cellId);
    if (!target || Math.abs(target.x - current.x) + Math.abs(target.z - current.z) !== 1) throw new Error('Можно перейти только в соседнюю клетку');
    location.cellId = target.id;
  } else if (action.type === 'enter') {
    if (location.position) throw new Error('Отряд уже находится на участке');
    let region = state.regions.find(entry => entry.cellId === location.cellId);
    if (!region) {
      region = generateWorldRegion(state.seed, state.map, location.cellId, state.catalog, state.settings);
      state.regions.push(region);
    }
    location.position = findWorldEntry(region, state.settings.blockSizeMeters);
    if (!region.monsters) {
      const cell = state.map.find(entry => entry.id === region.cellId)!;
      const biome = state.catalog.biomes.find(entry => entry.id === cell.biomeId)!;
      const population = populateRegion(region, biome, state.catalog, location.position, state.settings.blockSizeMeters);
      region.monsters = population.monsters;
      if (population.golemGuardPost) region.golemGuardPost = population.golemGuardPost;
    }
    location.monsters = structuredClone(region.monsters);
    advanceMonsters(region, location.monsters, location.position, state.settings.blockSizeMeters);
    location.motion = createWorldMotion(location.position, worldRegionSolid(region), state.settings.blockSizeMeters);
  } else if (action.type === 'leave') {
    if (!location.position) throw new Error('Отряд уже находится на макрокарте');
    const region = state.regions.find(entry => entry.cellId === location.cellId)!;
    if (location.monsterClock || location.motion?.sequence) { region.monsters = location.monsters; region.revision++; }
    delete location.monsterClock;
    delete location.monsters;
    location.position = null; delete location.motion;
  } else {
    const position = location.position;
    const region = state.regions.find(entry => entry.cellId === location.cellId);
    if (!position || !region) throw new Error('Сначала войдите на участок');
    if (action.type === 'move' || action.type === 'idle') {
      if (!movement || !Number.isSafeInteger(movement.usedAt) || movement.usedAt < 0) throw new Error('Нужен серверный допуск движения');
      const scale = state.settings.blockSizeMeters;
      if (action.type === 'move') {
        const next = applyWorldMovement(region, position, location.motion, action.frames, scale, movement.usedAt);
        location.position = next.position; location.motion = next.motion;
        if (next.metres || next.jumps) spendTravel(condition(), next.metres, next.jumps);
      }
      const clock = location.monsterClock;
      const canStep = !clock || movement.usedAt - clock.at >= worldMonsterStepMs;
      if (action.type === 'idle' && !canStep) return { state: input, outcome };
      if (location.monsters?.length) {
        const step = canStep ? ((clock?.step ?? 0) + 1) % 16 : undefined;
        if (step !== undefined) location.monsterClock = { at: movement.usedAt, step };
        advanceMonsters(region, location.monsters, location.position!, scale, step);
      }
    } else if (action.type === 'build') {
      const recipe = worldBuildingRecipes.find(entry => entry.id === action.recipeId), p = action.position;
      if (!recipe) throw new Error('Неизвестная постройка');
      validateWorldRecipePermit(recipePermit, recipe.id, actor.characterId);
      if (!insideRegion(region, p) || !worldBlockVisible(region, position, p, state.settings.blockSizeMeters)) throw new Error('Место строительства недостижимо');
      if (worldBlockAt(region, p) !== null || worldBodyIntersects(position, p, state.settings.blockSizeMeters)) throw new Error('Место строительства занято');
      if (worldBodyIntersects(worldSpawnPosition(region.spawn), p, state.settings.blockSizeMeters)) throw new Error('Нельзя перекрывать точку входа');
      if (!voxelNeighbors(p).some(next => insideRegion(region, next) && worldVoxelSolid(region, next))) throw new Error('Нужна опора для постройки');
      if (recipe.blockId === campfireBlock.id) {
        if (p.y < 1 || !worldVoxelSolid(region, { ...p, y: p.y - 1 })) throw new Error('Для костра нужна опора снизу');
        // Expeditions created before campfires still use their saved catalogue.
        if (!state.catalog.blocks.some(block => block.id === campfireBlock.id)) state.catalog.blocks.push(structuredClone(campfireBlock));
      }
      if (!state.catalog.blocks.some(block => block.id === recipe.blockId)) {
        if (recipe.blockId === torchBlock.id) state.catalog.blocks.push(structuredClone(torchBlock));
        else throw new Error('Постройка отсутствует в каталоге мира');
      }
      writeWorldBlock(region, p, recipe.blockId); region.revision++;
    } else if (action.type === 'camp' || action.type === 'rest' || action.type === 'supply') {
      const camp = action.type === 'camp' ? campRecipes.find(recipe => recipe.id === action.recipeId) : undefined;
      if (action.type !== 'supply') {
        const p = action.position;
        const station = action.type === 'rest' ? campfireBlock.id : camp?.station;
        if (!station || !insideRegion(region, p) || worldBlockAt(region, p) !== station
          || !worldBlockVisible(region, position, p, state.settings.blockSizeMeters))
          throw new Error('Подойдите к открытому костру');
      }
      const gatherer = actorGatherer(state, actor);
      if (action.type === 'rest') restAtCamp(condition());
      else {
        const supply = action.type === 'supply' ? supplyRecipes.find(recipe => recipe.id === action.recipeId) : undefined;
        const recipe = supply ?? camp;
        if (!recipe) throw new Error('Неизвестный рецепт припасов');
        validateWorldRecipePermit(recipePermit, recipe.id, actor.characterId);
        checkCargoCapacity(state, gatherer, recipe.outputs.reduce((sum, output) => sum + output.quantity, 0));
        if (supply) applySupply(condition(), supply);
        for (const output of recipe.outputs) addWorldLoot(gatherer.cargo, output);
        outcome.loot = recipe.outputs.map(output => ({ ...output }));
      }
    } else if (action.type === 'open-treasure') {
      const { site } = region, p = action.position;
      if (!site || !sameVoxel(site.chest, p)) throw new Error('Сундук с сокровищами не найден');
      if (site.opened) throw new Error('Отряд уже открыл этот сундук');
      if (worldBlockAt(region, p) !== closedTreasureBlock.id || !worldBlockVisible(region, position, p, state.settings.blockSizeMeters))
        throw new Error('Подойдите к сундуку');
      const gatherer = actorGatherer(state, actor), { loot } = worldSites[site.kind];
      checkCargoCapacity(state, gatherer, loot.reduce((sum, drop) => sum + drop.quantity, 0));
      for (const drop of loot) addWorldLoot(gatherer.cargo, drop);
      outcome.loot = loot.map(drop => ({ ...drop }));
      site.opened = true;
      writeWorldBlock(region, p, openTreasureBlock.id);
      region.revision++;
    } else if (action.type === 'fill') {
      validateWorldRecipePermit(recipePermit, waterFillingRecipe.id, actor.characterId);
      const p = action.position;
      if (!insideRegion(region, p) || !isWorldLiquid(region, worldBlockAt(region, p))) throw new Error('Выберите блок воды');
      if (!worldBlockVisible(region, position, p, state.settings.blockSizeMeters)) throw new Error('Вода недостижима: подойдите ближе');
      const gatherer = actorGatherer(state, actor);
      const { output } = waterFillingRecipe;
      checkCargoCapacity(state, gatherer, output.quantity);
      addWorldLoot(gatherer.cargo, output);
      outcome.loot = [{ ...output }];
    } else {
      if (!insideRegion(region, action.position)) throw new Error('Координаты за пределами участка');
      if (!worldBlockVisible(region, position, action.position, state.settings.blockSizeMeters))
        throw new Error('Блок недостижим: подойдите вплотную');
      const blockId = worldBlockAt(region, action.position);
      const block = state.catalog.blocks.find(entry => entry.id === blockId);
      if (!block?.harvest) throw new Error('Этот блок нельзя добыть');
      if (!tool || tool.instanceId !== action.toolInstanceId || tool.ownerCharacterId !== actor.characterId
        || !block.harvest.allowedToolClassIds.includes(tool.toolClassId) || !Number.isSafeInteger(tool.power) || tool.power < 1 || tool.power > 1000000
        || !Number.isSafeInteger(tool.usedAt) || tool.usedAt < 0) throw new Error('Нужен доступный инструмент подходящего класса');
      if (region.lastHitAt?.[actor.characterId] !== undefined && tool.usedAt - region.lastHitAt[actor.characterId] < 250) throw new Error('Слишком частые удары: дождитесь следующего удара');
      const gatherer = actorGatherer(state, actor);
      if (gatheringLevel(gatherer.xp) < block.harvest.level) throw new Error(`Нужен уровень собирателя ${block.harvest.level}`);
      const maximumYield = block.harvest.drops.filter(drop => drop.chanceBps > 0).reduce((sum, drop) => sum + drop.quantity, 0);
      checkCargoCapacity(state, gatherer, maximumYield);
      if (gatherer.xp > Number.MAX_SAFE_INTEGER - block.harvest.level) throw new Error('Исчерпан опыт собирателя');
      outcome.success = minigame({ resourceId: block.harvest.resourceId, resourceType: block.harvest.resourceType,
        resourceLevel: block.harvest.level, methodId: tool.toolClassId });
      if (outcome.success) {
        const health = worldBlockHealth(region, action.position, block);
        const power = Math.max(1, Math.floor(tool.power * effortForHit(condition())));
        const hp = Math.max(0, health.hp - power);
        (region.lastHitAt ??= {})[actor.characterId] = tool.usedAt;
        outcome.hit = { damage: health.hp - hp, hp, maxHp: health.maxHp, destroyed: hp === 0 };
        if (hp > 0) {
          (region.blockHealth ??= {})[`${action.position.x}:${action.position.y}:${action.position.z}`] = { hp, maxHp: health.maxHp };
          region.revision++; state.revision++;
          return { state, outcome };
        }
        for (const drop of block.harvest.drops) {
          const random = nextWorldRandom(state.rngState); state.rngState = random.state; outcome.rolls.push(random.bps);
          if (random.bps >= drop.chanceBps) continue;
          addWorldLoot(outcome.loot, { itemId: drop.itemId, quantity: drop.quantity });
        }
        for (const drop of outcome.loot) addWorldLoot(gatherer.cargo, drop);
        gatherer.xp += block.harvest.level; outcome.xpGained = block.harvest.level;
        writeWorldBlock(region, action.position, null); region.revision++;
        if (location.motion) location.motion.grounded = worldBodyGrounded(position, worldRegionSolid(region), state.settings.blockSizeMeters);
      }
    }
    if (action.type === 'build' || action.type === 'harvest')
      advanceMonsters(region, location.monsters ?? [], position, state.settings.blockSizeMeters);
  }
  state.revision++;
  return { state, outcome };
}
