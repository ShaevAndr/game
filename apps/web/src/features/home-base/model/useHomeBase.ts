import { useCallback, useEffect, useRef, useState } from 'react';
import type { HomeBaseAction, HomeBaseCommand, HomeBaseView } from '@game/core';
import { ApiError } from '../../../shared/api/http';
import { operationId } from '../../../shared/api/operation-id';
import { homeBaseApi } from '../api/home-base.api';

export function useHomeBase(characterId: string, onError: (message: string) => void, refreshInventory: () => Promise<void>) {
  const [view, setView] = useState<HomeBaseView | null>(null);
  const [clock, setClock] = useState({ serverTime: 0, receivedAt: 0 });
  const [busy, setBusy] = useState(false);
  const [unconfirmed, setUnconfirmed] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const pending = useRef<HomeBaseCommand | null>(null);
  const running = useRef(false);

  const update = useCallback((snapshot: HomeBaseView) => {
    setView(current => !current || snapshot.revision >= current.revision ? snapshot : current);
    setClock({ serverTime: snapshot.serverTime, receivedAt: Date.now() });
  }, []);

  const load = useCallback(async (signal?: AbortSignal) => {
    setLoadError(false);
    try { update(await homeBaseApi.get(characterId, signal)); }
    catch (error) {
      if (!signal?.aborted) { setLoadError(true); onError((error as Error).message); }
    }
  }, [characterId, onError, update]);

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal);
    return () => controller.abort();
  }, [load]);

  async function execute(action?: HomeBaseAction) {
    if (!view || running.current) return;
    const command = pending.current ?? (action && { operationId: operationId(), expectedRevision: view.revision, action });
    if (!command) return;
    running.current = true;
    setBusy(true);
    onError('');
    try {
      update(await homeBaseApi.execute(characterId, command));
      pending.current = null;
      setUnconfirmed(false);
      await refreshInventory().catch(error => onError((error as Error).message));
    } catch (error) {
      if (error instanceof ApiError && error.status < 500) {
        pending.current = null;
        setUnconfirmed(false);
        if (error.status === 409) await Promise.allSettled([load(), refreshInventory()]);
      } else {
        pending.current = command;
        setUnconfirmed(true);
      }
      onError((error as Error).message);
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  return { view, clock, load, loadError, busy, unconfirmed, execute };
}
