import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backpackStacks, homeBaseBuilds, homeBasePlot, homeBaseRegion, sameVoxel,
  type Content, type HomeBaseBuild, type VoxelPosition } from '@game/core';
import { useInventory } from '../inventory/model/useInventory';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { WorldViewport, type LocalWorldAction } from '../world/components/WorldViewport';
import { HomeBaseChest } from './components/HomeBaseChest';
import { useHomeBase } from './model/useHomeBase';
import '../world/world.css';
import './home-base.css';

interface Props {
  characterId: string;
  content: Content | null;
  inventoryOpen: boolean;
  onInventory: () => void;
  onWorld: () => void;
  onChanged: () => Promise<void>;
}

const buildingOptions: HomeBaseBuild[] = ['masonry', 'planks'];
const objectOptions: HomeBaseBuild[] = ['chest', 'herb'];

export function HomeBasePage({ characterId, content, inventoryOpen, onInventory, onWorld, onChanged }: Props) {
  const [error, setError] = useState('');
  const inventory = useInventory(characterId, setError);
  const refreshInventory = useCallback(async () => {
    await Promise.all([inventory.refresh(), onChanged()]);
  }, [inventory.refresh, onChanged]);
  const base = useHomeBase(characterId, setError, refreshInventory);
  const [selected, setSelected] = useState<HomeBaseBuild>('masonry');
  const [target, setTarget] = useState<VoxelPosition | null>(null);
  const [chest, setChest] = useState<string | null>(null);
  const [transferring, setTransferring] = useState(false);
  const transferRunning = useRef(false);
  const [tick, setTick] = useState(Date.now);
  const clockTime = base.clock.serverTime + Math.max(0, tick - base.clock.receivedAt);
  const hasCrops = base.view?.objects.some(object => object.kind === 'herb' && object.readyAt > clockTime) ?? false;
  useEffect(() => {
    if (!hasCrops) return;
    setTick(Date.now());
    const timer = window.setInterval(() => setTick(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [hasCrops]);

  const ripeCount = base.view?.objects.filter(object => object.kind === 'herb' && object.readyAt <= clockTime).length ?? 0;
  const region = useMemo(() => base.view && homeBaseRegion(base.view, clockTime), [base.view, ripeCount]);
  const aimed = target && base.view?.objects.find(object => sameVoxel(target, object.position));
  const seconds = aimed?.kind === 'herb' ? Math.max(0, Math.ceil((aimed.readyAt - clockTime) / 1000)) : 0;
  const targetInfo = aimed?.kind === 'chest' ? 'Деревянный сундук · E открыть'
    : aimed?.kind === 'herb' ? seconds > 0 ? `Лекарственная трава · созреет через ${seconds} с` : 'Лекарственная трава · E собрать'
    : aimed ? homeBaseBuilds[aimed.kind].name : '';
  const materials = inventory.view ? backpackStacks(inventory.view) : [];
  const locked = base.busy || base.unconfirmed || transferring;

  function act({ type, position, player }: LocalWorldAction) {
    if (type === 'build') {
      void base.execute({ type: 'place', kind: selected, position, player });
      return;
    }
    const object = base.view?.objects.find(entry => sameVoxel(entry.position, position));
    if (object?.kind === 'chest') {
      setError('');
      setChest(object.inventoryId);
      void inventory.refresh().catch(error => setError((error as Error).message));
    } else if (object?.kind === 'herb') {
      void base.execute({ type: 'harvest', position, player });
    } else if (object && type === 'hit') {
      void base.execute({ type: 'remove', position, player });
    }
  }

  async function transfer(instanceId: string, targetInventoryId: string, quantity: number) {
    if (transferRunning.current) return;
    transferRunning.current = true;
    setTransferring(true);
    setError('');
    try { await inventory.execute({ type: 'transfer', instanceId, targetInventoryId, quantity }, onChanged); }
    catch (error) { setError((error as Error).message); }
    finally { transferRunning.current = false; setTransferring(false); }
  }

  function options(kinds: HomeBaseBuild[]) {
    return kinds.map(kind => <button key={kind} aria-pressed={kind === selected} disabled={locked} onClick={() => setSelected(kind)}>
      {homeBaseBuilds[kind].name}
      <small>{homeBaseBuilds[kind].ingredients.map(({ itemId, quantity }) => {
        const name = content?.items.find(item => item.id === itemId)?.name ?? itemId;
        const available = materials.filter(stack => stack.itemId === itemId).reduce((sum, stack) => sum + stack.quantity, 0);
        return <span key={itemId} className={inventory.view && available < quantity ? 'home-base-missing' : undefined}>
          {name} × {quantity}
        </span>;
      })}</small>
    </button>);
  }

  return <section className="panel home-base">
    <header className="home-base-heading"><h2>База</h2><button className="ghost" onClick={onWorld}>В мир</button></header>
    {!chest && <ErrorNotice message={error} onDismiss={() => setError('')}/>}
    {base.unconfirmed && <button className="ghost" disabled={base.busy} onClick={() => void base.execute()}>Проверить последнее действие</button>}
    {region && base.view ? <>
      <div className="home-base-tools">
        <section><h3>Блоки</h3><div>{options(buildingOptions)}</div></section>
        <section><h3>Предметы и посадки</h3><div>{options(objectOptions)}</div></section>
      </div>
      <p className="home-base-controls">WASD — движение · ПКМ — поставить · ЛКМ — разобрать блок · E — использовать</p>
      <WorldViewport region={region} position={homeBasePlot.spawn} revision={base.view.revision}
        locked={locked} paused={inventoryOpen || !!chest} targetInfo={targetInfo} onSelect={setTarget}
        onInventory={onInventory} onLocalAction={act}/>
    </> : base.loadError
      ? <button className="ghost" onClick={() => void base.load()}>Загрузить базу снова</button>
      : <p role="status">Загрузка базы…</p>}
    {chest && <HomeBaseChest key={chest} inventoryId={chest} view={inventory.view} busy={transferring} error={error}
      onTransfer={transfer} onClose={() => setChest(null)} />}
  </section>;
}
