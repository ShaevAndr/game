import type { HomeBaseCommand, HomeBaseView } from '@game/core';
import { request } from '../../../shared/api/http';

export const homeBaseApi = {
  get: (characterId: string, signal?: AbortSignal) =>
    request<HomeBaseView>(`/characters/${characterId}/home-base`, { signal }),
  execute: (characterId: string, command: HomeBaseCommand) =>
    request<HomeBaseView>(`/characters/${characterId}/home-base/actions`, { body: command, signal: AbortSignal.timeout(10000) }),
};
