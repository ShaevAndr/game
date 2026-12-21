import { useLiveRefresh } from '../../../shared/model/useLiveRefresh';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { InventoryView, Party, WorldAction, WorldCargoDocument, WorldCommandResult, WorldExpeditionView } from '@game/core';
import { ApiError } from '../../../shared/api/http';
import { operationId } from '../../../shared/api/operation-id';
import { inventoryApi } from '../../inventory/api/inventory.api';
import { worldApi } from '../api/world.api';
import { monotonicEpoch, type LocalWorldDayClock } from './day-clock';
import { parsePendingWorldCommand, pendingOperationId, type PendingWorldCommand } from './commands';

export function useWorld(playerId: string, characterId: string, party: Party | null, onChanged: () => Promise<void>, onRoom: (id: string) => void) {
  const key = `world-operation:${playerId}:${characterId}`;
  const [view, setView] = useState<WorldExpeditionView | null>(null), [inventory, setInventory] = useState<InventoryView | null>(null);
  const [cargo, setCargo] = useState<WorldCargoDocument[]>([]), [ready, setReady] = useState(false), [stale, setStale] = useState(true);
  const [error, setError] = useState(''), [loadError, setLoadError] = useState(''), [cargoError, setCargoError] = useState(''), [inventoryError, setInventoryError] = useState('');
  const [clock, setClock] = useState<(LocalWorldDayClock & { worldId: string }) | null>(null);
  const [motionReset, setMotionReset] = useState(0);
  const [busy, setBusy] = useState(false), [pending, setPending] = useState<PendingWorldCommand | null>(() => {
    try { return parsePendingWorldCommand(sessionStorage.getItem(key)); } catch { return null; }
  });
  const pendingRef = useRef(pending), viewRef = useRef(view), sending = useRef(false), sequence = useRef(0), mounted = useRef(true);
  const changed = useRef(onChanged); changed.current = onChanged; pendingRef.current = pending; viewRef.current = view;
  const collectionAttempt = useRef('');
  const importedDocuments = useRef(new Set<string>());
  const finish = useCallback((command: PendingWorldCommand) => {
    if (pendingRef.current && pendingOperationId(pendingRef.current) === pendingOperationId(command)) {
      sessionStorage.removeItem(key); pendingRef.current = null; setPending(null);
    }
  }, [key]);
  const report = useCallback((result: WorldCommandResult) => {
    const outcome = result.outcome;
    if (outcome.type === 'harvest' && !outcome.success && (!outcome.hit || outcome.hit.destroyed))
      setError('Добыча не удалась. Попробуйте ещё раз.');
  }, []);
  const refresh = useCallback(async (signal?: AbortSignal) => {
    const attempt = ++sequence.current;
    const live = () => mounted.current && !signal?.aborted && attempt === sequence.current;
    const loadWorld = async () => {
      try {
        const current = await worldApi.current(signal);
        const snapshot = current.worldId ? await worldApi.get(current.worldId, signal) : null;
        const next = snapshot?.status === 'closed' ? null : snapshot;
        if (live()) {
          if (next?.dayClock) setClock({ ...next.dayClock, worldId: next.id, receivedAt: monotonicEpoch() });
          else setClock(null);
          setView(previous => previous?.id === next?.id && previous?.revision === next?.revision && previous?.partyRevision === next?.partyRevision && previous?.healthBps === next?.healthBps && JSON.stringify(previous?.encounters) === JSON.stringify(next?.encounters) ? previous : next);
          setStale(current.state === 'closing'); setLoadError(''); setReady(true);
        }
      } catch (reason) {
        if (live()) { setStale(true); setLoadError((reason as Error).message);
          if (reason instanceof ApiError && (reason.status === 403 || reason.status === 409)) setView(null); }
      }
    };
    const inventorySignal = signal ? AbortSignal.any([signal, AbortSignal.timeout(10000)]) : AbortSignal.timeout(10000);
    const results = await Promise.allSettled([loadWorld(), worldApi.cargo(characterId, signal), inventoryApi.get(characterId, inventorySignal)]);
    if (!live()) return;
    const documents = results[1], backpack = results[2];
    if (documents.status === 'fulfilled') {
      setCargo(documents.value); setCargoError('');
      const imported = documents.value.filter(document => document.status === 'imported');
      if (imported.some(document => !importedDocuments.current.has(document.id))) void changed.current().catch(() => {});
      importedDocuments.current = new Set(imported.map(document => document.id));
    } else setCargoError(documents.reason.message);
    if (backpack.status === 'fulfilled') { setInventory(backpack.value); setInventoryError(''); } else { setInventory(null); setInventoryError(backpack.reason.message); }
    const saved = pendingRef.current;
    if (!saved || sending.current) return;
    if (saved.kind === 'claim') {
      if (documents.status === 'fulfilled' && documents.value.some(document => document.id === saved.manifestId && document.status === 'imported')) {
        finish(saved); void changed.current().catch(() => {});
      }
      return;
    }
    try {
      const receipt = await worldApi.operation(saved.kind === 'start' ? saved.request.worldId : saved.worldId, pendingOperationId(saved), signal);
      if (!live() || receipt.state !== 'complete' || !receipt.result) return;
      finish(saved); setStale(true); setError('');
      if ('outcome' in receipt.result.body) report(receipt.result.body); else { setError(receipt.result.body.message); if (saved.kind === 'action' && saved.command.action.type === 'move') setMotionReset(value => value + 1); }
      void changed.current().catch(() => {});
    } catch { /* An absent receipt or unavailable service keeps the original command retryable. */ }
  }, [characterId, finish, report]);
  const membership = party?.members.find(member => member.playerId === playerId)?.membershipId;
  useEffect(() => {
    mounted.current = true; setView(null); setStale(true); setReady(false);
    return () => { sequence.current++; };
  }, [refresh, party?.id, party?.revision, membership]);
  useLiveRefresh('world', true, refresh, reason => setLoadError(reason.message), `${party?.id}:${party?.revision}:${membership}`);

  useEffect(() => () => { mounted.current = false; sequence.current++; }, []);

  const send = async (command: PendingWorldCommand) => {
    if (sending.current || pendingRef.current && pendingOperationId(pendingRef.current) !== pendingOperationId(command)) return;
    // Persist before sending: an uncertain network result must retain the same operation ID.
    try { sessionStorage.setItem(key, JSON.stringify(command)); } catch { setError('Не удалось сохранить действие в браузере. Проверьте доступ к хранилищу.'); return; }
    let motionApplied = false;
    const idle = command.kind === 'action' && command.command.action.type === 'idle';
    const moving = command.kind === 'action' && command.command.action.type === 'move';
    sending.current = true; pendingRef.current = command; setPending(command); setBusy(true); setError('');
    sequence.current++;
    try {
      if (command.kind === 'claim') { await worldApi.claim(command.manifestId, command.command); }
      else {
        const result = command.kind === 'start' ? await worldApi.start(command.request) : await worldApi.execute(command.worldId, command.command);
        if (mounted.current) {
          report(result);
          if ((moving || idle) && result.motion) {
            const current = viewRef.current;
            if (current?.id === result.worldId && result.revision >= current.revision && current.location) {
              const { position, ...motion } = result.motion;
              const next = { ...current, revision: result.revision, condition: result.condition ?? current.condition, location: { ...current.location, monsters: result.monsters, position, motion } };
              viewRef.current = next; setView(next); setStale(false); motionApplied = true;
            }
          }
        }
      }
      if (mounted.current) finish(command);
      else sessionStorage.removeItem(key);
      if (!moving && !idle) void changed.current().catch(() => {});
    } catch (reason) {
      if (reason instanceof ApiError && reason.status < 500) {
        if (mounted.current) { finish(command); if (moving) setMotionReset(value => value + 1); } else sessionStorage.removeItem(key);
      }
      if (mounted.current) setError(reason instanceof DOMException && reason.name === 'TimeoutError' ? 'Ответ задерживается. Действие сохранено; можно безопасно повторить запрос.' : (reason as Error).message);
    } finally {
      sending.current = false;
      if (mounted.current) { setBusy(false); if (!motionApplied) { setStale(true); void refresh(); } }
    }
  };
  useEffect(() => {
    if (!view?.cargo.length || !ready || stale || busy || pending || sending.current || pendingRef.current) return;
    const revision = `${view.id}:${view.revision}`;
    if (collectionAttempt.current === revision) return;
    collectionAttempt.current = revision;
    void send({ kind: 'action', worldId: view.id, command: { operationId: operationId(), expectedRevision: view.revision, action: { type: 'collect' } } });
  }, [view, ready, stale, busy, pending]);
  const active = view?.encounters?.find(row => row.active);
  const monsters = (view?.location?.monsters ?? []).filter(mob => !view?.encounters?.some(row =>
    row.cellId === view.location?.cellId && row.kind === mob.kind));
  const contact = monsters.find(m => m.contact && m.chasing) ?? monsters.find(m => m.contact);
  const [rosterOpen, setRosterOpen] = useState(false);
  const rosterContact = useRef('');
  const contactKey = view && contact ? `${view.id}:${view.location?.cellId}:${contact.kind}` : '';
  const group = (view?.members.length ?? 0) > 1;
  const choosingRoster = rosterOpen && !!contactKey && rosterContact.current === contactKey && !active && group
    && view?.leaderPlayerId === playerId;
  const startFight = async (participantIds?: string[]) => {
    if (!view || !contact || stale || pendingRef.current || sending.current || view.leaderPlayerId !== playerId) return;
    sending.current = true; setBusy(true); setError('');
    try {
      const result = await worldApi.encounter(view.id, {
        kind: contact.kind, revision: view.revision,
        ...(participantIds ? { participantIds, partyRevision: view.partyRevision } : {}),
      });
      if (mounted.current) onRoom(result.id);
    } catch (reason) {
      if (mounted.current) { setError((reason as Error).message); void refresh(); }
    } finally { sending.current = false; if (mounted.current) setBusy(false); }
  };
  const fight = () => {
    if (active) { onRoom(active.id); return; }
    if (!contactKey || !view || busy || stale || pendingRef.current || sending.current || view.leaderPlayerId !== playerId) return;
    if (group) {
      rosterContact.current = contactKey;
      setRosterOpen(true);
    } else void startFight();
  };
  useEffect(() => {
    if (contactKey) return;
    if (!view) return; // A party refresh temporarily clears the view.
    rosterContact.current = '';
    setRosterOpen(false);
  }, [contactKey, view]);
  const lastAttack = useRef('');
  useEffect(() => {
    if (!view || active || busy || pending || stale || !contact?.chasing || view.leaderPlayerId !== playerId) return;
    const key = view.id + ':' + view.revision;
    if (group ? rosterContact.current === contactKey : lastAttack.current === key) return;
    lastAttack.current = key;
    fight();
  }, [view, busy, pending, stale, active, contact, playerId, contactKey, group]);
  const trophies = view?.encounters?.filter(row => row.pendingTrophyCharacterIds.includes(characterId)) ?? [];
  return { clock: clock?.worldId === view?.id ? clock : null, trophies, characterId, onRoom, monsters, contact, active, fight, choosingRoster, startFight,
    declineRoster: () => { if (!sending.current) setRosterOpen(false); }, view, inventory, cargo, ready, stale, error: error || loadError, cargoError, inventoryError, busy, motionReset, moving: busy && pending?.kind === 'action' && ['move', 'idle'].includes(pending.command.action.type), pending: !!pending && !busy, refresh: () => { void refresh(); },
    start: () => { if (!pendingRef.current && !sending.current) void send({ kind: 'start', request: { worldId: operationId(), operationId: operationId() } }); },
    act: (action: WorldAction) => { const current = viewRef.current;
      if (current && !pendingRef.current && !sending.current && !stale) { void send({ kind: 'action', worldId: current.id, command: { operationId: operationId(), expectedRevision: current.revision, action } }); return true; } return false; },
    claim: (manifestId: string) => { if (!pendingRef.current && !sending.current) void send({ kind: 'claim', manifestId, command: { operationId: operationId(), characterId } }); },
    retry: () => { if (pendingRef.current) void send(pendingRef.current); },
  };
}
