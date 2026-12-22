import { useEffect, useRef, useState } from 'react';
import { worldIdSchema, type CurrentWorldExpedition, type WorldMapEntry, type WorldMapView } from '@game/core';
import { ApiError } from '../../../shared/api/http';
import { operationId } from '../../../shared/api/operation-id';
import { useLiveRefresh } from '../../../shared/model/useLiveRefresh';
import { worldApi } from '../../world/api/world.api';
import { worldMapApi } from '../api/world-map.api';

export function useWorldMap(mapId: string, characterId: string) {
  const [map, setMap] = useState<WorldMapView | null>(null);
  const [expedition, setExpedition] = useState<CurrentWorldExpedition | null>(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [reload, setReload] = useState(0);
  const [busy, setBusy] = useState(false);
  const mounted = useRef(true);
  const running = useRef(false);
  const attempts = useRef(new Map<string, string>());

  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    setLoadError('');
    void worldMapApi.get(mapId, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)])).then(snapshot => {
      if (!controller.signal.aborted) setMap(snapshot);
    }).catch(error => {
      if (!controller.signal.aborted) setLoadError((error as Error).message);
    });
    return () => controller.abort();
  }, [mapId, reload]);

  useLiveRefresh('world', true, async signal => {
    const result = await worldApi.current(signal);
    if (!signal.aborted) setExpedition(result);
  }, undefined, characterId);

  async function enter(locationId: string): Promise<WorldMapEntry | undefined> {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setActionError('');
    const storageKey = `atlas-entry:${characterId}:${mapId}:${locationId}`;
    let id = attempts.current.get(locationId);
    try {
      const stored = worldIdSchema.safeParse(sessionStorage.getItem(storageKey));
      if (!id && stored.success) id = stored.data;
    } catch { /* The in-memory receipt remains retryable on this page. */ }
    id ??= operationId();
    attempts.current.set(locationId, id);
    try { sessionStorage.setItem(storageKey, id); } catch { /* See above. */ }
    const finish = () => {
      attempts.current.delete(locationId);
      try { sessionStorage.removeItem(storageKey); } catch { /* The command already settled. */ }
    };
    try {
      const result = await worldMapApi.enter(mapId, locationId, id);
      finish();
      if (mounted.current) return result;
    } catch (reason) {
      if (reason instanceof ApiError && reason.status < 500) finish();
      if (mounted.current) setActionError((reason as Error).message);
    } finally {
      running.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return { map, expedition, loadError, actionError, busy, enter, clearActionError: () => setActionError(''),
    reload: () => setReload(value => value + 1) };
}
