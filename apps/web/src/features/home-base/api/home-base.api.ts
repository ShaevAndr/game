import type { HomeBaseCommand, HomeBaseTerrain, HomeBaseView } from '@game/core';
import { request } from '../../../shared/api/http';

export interface HomeBaseScene {
  plot: { minY: number };
  terrain: HomeBaseTerrain;
}

export const homeBaseApi = {
  get: (characterId: string, signal?: AbortSignal) =>
    request<HomeBaseView>(`/characters/${characterId}/home-base`, { signal }),
  scene: (characterId: string, signal?: AbortSignal) =>
    request<HomeBaseScene>(`/characters/${characterId}/home-base/scene`, { signal }),
  execute: (characterId: string, command: HomeBaseCommand) =>
    request<HomeBaseView>(`/characters/${characterId}/home-base/actions`, { body: command, signal: AbortSignal.timeout(10000) }),
};
