import { z } from 'zod';

export const homeBaseSeasonSchema = z.enum(['summer', 'winter']);
export type HomeBaseSeason = z.infer<typeof homeBaseSeasonSchema>;

export const classicHomeBaseKinds = ['masonry', 'planks', 'chest', 'herb'] as const;
export const homeBaseBuildKinds = [...classicHomeBaseKinds, 'granite', 'basalt'] as const;
export type HomeBaseBuild = typeof homeBaseBuildKinds[number];

const id = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const materialStack = z.object({ itemId: id, quantity: z.number().int().min(1).max(99999) }).strict();
const roleSchema = z.enum([
  'bedrock', 'rock', 'subsoil', 'surface', 'stream', 'reeds', 'ground-cover',
  'tree-trunk', 'tree-canopy', 'opal-deposit', 'quartz-deposit', 'chest', 'artifact',
]);
export type HomeBaseGenerationRole = z.infer<typeof roleSchema>;

export const homeBaseBlockGroupSchema = z.object({ id, name: z.string().min(1) }).strict();
export type HomeBaseBlockGroup = z.infer<typeof homeBaseBlockGroupSchema>;

export const homeBaseBlockDefinitionSchema = z.object({
  kind: id.refine(kind => kind !== 'air'),
  name: z.string().min(1),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  maxHp: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER),
  allowedToolClassIds: z.array(id),
  drops: z.array(materialStack),
  groupIds: z.array(id),
  passable: z.boolean().optional(),
  liquid: z.boolean().optional(),
  model: z.string().min(1).optional(),
  generation: z.object({ role: roleSchema, seasons: z.array(homeBaseSeasonSchema).min(1) }).strict().optional(),
  build: z.object({
    ingredients: z.array(materialStack).min(1),
    salvage: z.array(materialStack),
    primaryIngredientItemId: id.optional(),
  }).strict().optional(),
}).strict().superRefine((block, ctx) => {
  const { kind, generation, build, maxHp, allowedToolClassIds } = block;
  const role = generation?.role;
  if ((role === 'chest') !== (kind === 'treasure') || (role === 'bedrock') !== (kind === 'bedrock')) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['kind'], message: 'Неверный вид тайника или основания' });
  }
  const buildKind = homeBaseBuildKinds.some(candidate => candidate === kind);
  if (buildKind !== !!build || (build && generation) ||
      (build && kind !== 'herb' && (!maxHp || !allowedToolClassIds.length))) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['build'], message: 'Неверное описание постройки' });
  }
});
export type HomeBaseBlockDefinition = z.infer<typeof homeBaseBlockDefinitionSchema>;

const classicHomeBaseBuilds = {
  masonry: {
    name: 'Каменный блок', primaryIngredientItemId: 'flint',
    maxHp: 40, preferredToolClassId: 'pickaxe',
    ingredients: [{ itemId: 'flint', quantity: 2 }, { itemId: 'tree-resin', quantity: 1 }],
    salvage: [{ itemId: 'flint', quantity: 1 }],
  },
  planks: {
    name: 'Деревянный блок', primaryIngredientItemId: 'oak-wood',
    maxHp: 30, preferredToolClassId: 'axe',
    ingredients: [{ itemId: 'oak-wood', quantity: 2 }, { itemId: 'tree-resin', quantity: 1 }],
    salvage: [{ itemId: 'oak-wood', quantity: 1 }],
  },
  chest: {
    name: 'Деревянный сундук',
    maxHp: 30, preferredToolClassId: 'axe',
    ingredients: [{ itemId: 'oak-wood', quantity: 4 }, { itemId: 'tree-resin', quantity: 1 }],
    salvage: [{ itemId: 'oak-wood', quantity: 2 }],
  },
  herb: {
    name: 'Лекарственная трава', primaryIngredientItemId: 'healing-herb',
    ingredients: [{ itemId: 'healing-herb', quantity: 1 }],
    salvage: [],
  },
} as const;

const flint = (quantity: number) => ({ itemId: 'flint', quantity });
const peat = [{ itemId: 'peat', quantity: 1 }];
export const homeBaseTreasure = [{ itemId: 'opal-ore', quantity: 2 }, { itemId: 'quartz', quantity: 2 }];
const surfaceTools = ['pickaxe', 'shovel'];
const plantTools = ['axe', 'sickle', 'blade'];

function terrainBlock(
  kind: string, name: string, color: string, maxHp: number, role: HomeBaseGenerationRole,
  groupIds: string[], allowedToolClassIds: string[], variant: {
    season?: HomeBaseSeason;
    drops?: HomeBaseBlockDefinition['drops'];
    passable?: boolean;
    liquid?: boolean;
    model?: string;
  } = {},
): HomeBaseBlockDefinition {
  const { season, drops = [], ...metadata } = variant;
  return {
    kind, name, color, maxHp, allowedToolClassIds, groupIds, drops,
    generation: { role, seasons: season ? [season] : ['summer', 'winter'] },
    ...metadata,
  };
}

function buildBlock(
  kind: HomeBaseBuild, name: string, color: string, maxHp: number, allowedToolClassIds: string[],
  groupIds: string[], recipe: { ingredients: readonly z.infer<typeof materialStack>[];
    salvage: readonly z.infer<typeof materialStack>[]; primaryIngredientItemId?: string },
  model?: string,
): HomeBaseBlockDefinition {
  return {
    kind, name, color, maxHp, allowedToolClassIds, groupIds, drops: [],
    build: { ingredients: [...recipe.ingredients], salvage: [...recipe.salvage],
      ...(recipe.primaryIngredientItemId && { primaryIngredientItemId: recipe.primaryIngredientItemId }) },
    ...(kind === 'herb' && { passable: true }),
    ...(model && { model }),
  };
}

export const seasonalHomeBaseGroups: HomeBaseBlockGroup[] = [
  { id: 'terrain', name: 'Рельеф' },
  { id: 'stream', name: 'Ручей' },
  { id: 'vegetation', name: 'Растительность' },
  { id: 'trees', name: 'Деревья' },
  { id: 'ore', name: 'Рудные жилы' },
  { id: 'treasure', name: 'Находки' },
  { id: 'building', name: 'Строительные блоки' },
  { id: 'processed-stone', name: 'Обработанный камень' },
  { id: 'granite', name: 'Гранит' },
  { id: 'basalt', name: 'Базальт' },
];

export const seasonalHomeBaseBlocks: HomeBaseBlockDefinition[] = [
  terrainBlock('bedrock', 'Скальное основание', '#414653', 0, 'bedrock', ['terrain'], []),
  terrainBlock('stone', 'Каменная порода', '#81858a', 20, 'rock', ['terrain'], ['pickaxe'], { drops: [flint(1)] }),
  terrainBlock('soil', 'Грунт', '#79533a', 12, 'subsoil', ['terrain'], surfaceTools, { drops: peat }),
  terrainBlock('grass', 'Дёрн', '#598345', 10, 'surface', ['terrain'], surfaceTools, { season: 'summer', drops: peat }),
  terrainBlock('snowy-grass', 'Заснеженный дёрн', '#dce7ec', 10, 'surface', ['terrain'], surfaceTools, { season: 'winter', drops: peat }),
  terrainBlock('water', 'Вода ручья', '#3b93ad', 0, 'stream', ['stream'], [],
    { season: 'summer', passable: true, liquid: true }),
  terrainBlock('ice', 'Лёд ручья', '#9cc9df', 20, 'stream', ['stream'], ['pickaxe'], { season: 'winter' }),
  terrainBlock('reeds', 'Камыш', '#8d8743', 10, 'reeds', ['vegetation'], plantTools,
    { season: 'summer', passable: true, model: 'reeds', drops: [{ itemId: 'reed', quantity: 1 }] }),
  terrainBlock('frozen-reeds', 'Камыш в инее', '#a3aaa0', 10, 'reeds', ['vegetation'], plantTools,
    { season: 'winter', passable: true, model: 'reeds', drops: [{ itemId: 'reed', quantity: 1 }] }),
  terrainBlock('tall-grass', 'Высокая трава', '#779c47', 10, 'ground-cover', ['vegetation'], plantTools,
    { season: 'summer', passable: true, model: 'grass', drops: [{ itemId: 'wild-flax', quantity: 1 }] }),
  terrainBlock('frosted-grass', 'Трава в инее', '#a5b7a5', 10, 'ground-cover', ['vegetation'], plantTools,
    { season: 'winter', passable: true, model: 'grass', drops: [{ itemId: 'wild-flax', quantity: 1 }] }),
  terrainBlock('oak-trunk', 'Дубовый ствол', '#775036', 30, 'tree-trunk', ['vegetation', 'trees'], ['axe'],
    { drops: [{ itemId: 'oak-wood', quantity: 2 }, { itemId: 'tree-resin', quantity: 1 }] }),
  terrainBlock('oak-leaves', 'Дубовая листва', '#3e6c38', 10, 'tree-canopy', ['vegetation', 'trees'], ['axe'],
    { season: 'summer', passable: true, model: 'leaves' }),
  terrainBlock('snowy-oak-leaves', 'Заснеженная дубовая крона', '#a0b9b2', 10, 'tree-canopy', ['vegetation', 'trees'], ['axe'],
    { season: 'winter', passable: true, model: 'leaves' }),
  terrainBlock('opal', 'Опаловая руда', '#b578d5', 32, 'opal-deposit', ['ore'], ['pickaxe'],
    { drops: [{ itemId: 'opal-ore', quantity: 1 }] }),
  terrainBlock('quartz-vein', 'Кварцевая жила', '#c4bfd4', 36, 'quartz-deposit', ['ore'], ['pickaxe'],
    { drops: [{ itemId: 'quartz', quantity: 1 }] }),
  terrainBlock('treasure', 'Тайник с сокровищами', '#ac793d', 0, 'chest', ['treasure'], [],
    { model: 'chest', drops: homeBaseTreasure }),
  terrainBlock('cave-artifact', 'Пещерный артефакт', '#d66e53', 25, 'artifact', ['treasure'], ['pickaxe'],
    { drops: [{ itemId: 'quartz', quantity: 2 }] }),
  buildBlock('masonry', classicHomeBaseBuilds.masonry.name, '#9babb8', 40, ['pickaxe'], ['building'], classicHomeBaseBuilds.masonry),
  buildBlock('planks', classicHomeBaseBuilds.planks.name, '#b48451', 30, ['axe'], ['building'], classicHomeBaseBuilds.planks),
  buildBlock('chest', classicHomeBaseBuilds.chest.name, '#936032', 30, ['axe'], ['building'], classicHomeBaseBuilds.chest, 'chest'),
  buildBlock('herb', classicHomeBaseBuilds.herb.name, '#468751', 0, [], ['vegetation'], classicHomeBaseBuilds.herb, 'sprout'),
  buildBlock('granite', 'Тёсаный гранит', '#a88a82', 50, ['pickaxe'], ['building', 'processed-stone', 'granite'],
    { ingredients: [flint(12)], salvage: [flint(4)] }),
  buildBlock('basalt', 'Тёсаный базальт', '#535660', 60, ['pickaxe'], ['building', 'processed-stone', 'basalt'],
    { ingredients: [flint(20), { itemId: 'tree-resin', quantity: 1 }], salvage: [flint(6)] }),
];

interface SceneBuild {
  name: string;
  ingredients: readonly z.infer<typeof materialStack>[];
  salvage: readonly z.infer<typeof materialStack>[];
  primaryIngredientItemId?: string;
  color?: string;
  groupIds?: string[];
  allowedToolClassIds?: string[];
  model?: string;
  passable?: boolean;
}
interface StructureBuild extends SceneBuild {
  maxHp: number;
  preferredToolClassId: string;
}
type SeasonalBuilds = Record<Exclude<HomeBaseBuild, 'herb'>, StructureBuild> & { herb: SceneBuild };
type SceneBuilds = Pick<SeasonalBuilds, typeof classicHomeBaseKinds[number]> & Partial<Pick<SeasonalBuilds, 'granite' | 'basalt'>>;
type BuildDefinition = Pick<HomeBaseBlockDefinition, 'kind' | 'name' | 'color' | 'maxHp'> &
  Partial<Pick<HomeBaseBlockDefinition, 'build' | 'groupIds' | 'allowedToolClassIds' | 'model' | 'passable'>>;

function seasonalBuildsFrom(blocks: readonly BuildDefinition[]): SeasonalBuilds {
  const build = (kind: HomeBaseBuild) => {
    const block = blocks.find(candidate => candidate.kind === kind);
    if (!block?.build) throw new Error(`Отсутствует рецепт постройки: ${kind}`);
    const { name, color, groupIds, allowedToolClassIds, maxHp, model, passable } = block;
    return { ...block.build, name, color, groupIds, allowedToolClassIds, maxHp,
      ...(model && { model }), ...(passable && { passable }) };
  };
  const structure = (kind: Exclude<HomeBaseBuild, 'herb'>): StructureBuild => {
    const definition = build(kind);
    const preferredToolClassId = definition.allowedToolClassIds?.[0];
    if (!preferredToolClassId || !definition.maxHp) throw new Error(`Отсутствуют параметры прочности постройки: ${kind}`);
    return { ...definition, preferredToolClassId };
  };
  const { maxHp: _herbHp, ...herb } = build('herb');
  return { masonry: structure('masonry'), planks: structure('planks'), chest: structure('chest'),
    herb, granite: structure('granite'), basalt: structure('basalt') };
}

export const seasonalHomeBaseBuilds = seasonalBuildsFrom(seasonalHomeBaseBlocks);

// Keep direct lookup available to callers that display the complete build-kind union.
export const homeBaseBuilds = {
  ...classicHomeBaseBuilds, granite: seasonalHomeBaseBuilds.granite, basalt: seasonalHomeBaseBuilds.basalt,
};

export function homeBaseSceneBuilds(terrain?: { season?: HomeBaseSeason; materials: readonly BuildDefinition[] }): SceneBuilds {
  return terrain?.season ? seasonalBuildsFrom(terrain.materials) : classicHomeBaseBuilds;
}
