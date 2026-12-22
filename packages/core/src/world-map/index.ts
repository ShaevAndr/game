import { z } from 'zod';

export const defaultWorldMapId = 'borderlands';
export const worldMapIdSchema = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
export const expeditionProfileSchema = z.enum(['forest', 'foothills']);
const image = z.string().max(255).regex(/^\/assets\/(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.(?:png|webp|jpe?g|avif)$/);
const coordinate = z.number().int().min(0).max(10000);
const name = z.string().trim().min(2).max(80);
const description = z.string().trim().max(500);

export const worldMapTargetSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('expedition'), key: expeditionProfileSchema }).strict(),
  z.object({ kind: z.literal('dungeon'), key: worldMapIdSchema, waves: z.array(worldMapIdSchema).min(1).max(20) }).strict(),
  z.object({ kind: z.literal('world-boss'), key: worldMapIdSchema }).strict(),
  z.object({ kind: z.literal('map'), key: worldMapIdSchema }).strict(),
  z.object({ kind: z.literal('base'), key: z.literal('personal') }).strict(),
]);

export const worldMapLocationSchema = z.object({
  id: worldMapIdSchema, mapId: worldMapIdSchema, name, description, image,
  x: coordinate, y: coordinate, minimumLevel: z.number().int().min(1).max(1000).default(1),
  order: z.number().int().min(0).max(1000).default(0), target: worldMapTargetSchema,
}).strict();

export const worldMapSchema = z.object({
  id: worldMapIdSchema, name, description, image,
  imageWidth: z.number().int().min(1).max(8192), imageHeight: z.number().int().min(1).max(8192),
}).strict();

export const worldMapCatalogSchema = z.object({
  maps: z.array(worldMapSchema).max(128), locations: z.array(worldMapLocationSchema).max(2000),
}).strict().superRefine(({ maps, locations }, context) => {
  for (const [key, entries] of [['maps', maps], ['locations', locations]] as const) {
    if (new Set(entries.map(entry => entry.id)).size !== entries.length) {
      context.addIssue({ code: 'custom', path: [key], message: 'Повтор идентификатора на карте мира' });
    }
  }
  for (const [index, location] of locations.entries()) {
    if (location.target.kind === 'map' && location.target.key === location.mapId) {
      context.addIssue({ code: 'custom', path: ['locations', index, 'target'], message: 'Переход ведёт на ту же карту' });
    }
  }
});

export const expeditionDestinationSchema = z.object({ id: worldMapIdSchema, mapId: worldMapIdSchema, name, profile: expeditionProfileSchema }).strict();
export const enterWorldMapLocationSchema = z.object({ operationId: z.string().uuid().transform(id => id.toLowerCase()) }).strict();
export type ExpeditionDestination = z.infer<typeof expeditionDestinationSchema>;
export type WorldMap = z.infer<typeof worldMapSchema>;
export type WorldMapLocation = z.infer<typeof worldMapLocationSchema>;
export type WorldMapTarget = z.infer<typeof worldMapTargetSchema>;
export type WorldMapCatalog = z.infer<typeof worldMapCatalogSchema>;
export type WorldMapView = WorldMap & { locations: (Omit<WorldMapLocation, 'target'> & { kind: WorldMapTarget['kind'] })[] };
export type WorldMapEntry = { kind: 'expedition'; worldId: string } | { kind: 'battle'; battleId: string }
  | { kind: 'map'; mapId: string } | { kind: 'base' };
export interface MapBattleEncounter { mapId: string; locationId: string; kind: 'dungeon' | 'world-boss'; key: string }
