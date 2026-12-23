import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { backpackStacks, homeBaseBuilds, homeBaseFeatureAt, homeBaseFeatureHp, homeBaseRegion, homeBaseTerrainReader, sameVoxel,
  type Content, type HomeBaseBuild, type VoxelPosition } from '@game/core';
import { useInventory } from '../inventory/model/useInventory';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { WorldViewport, type LocalWorldAction } from '../world/components/WorldViewport';
import { worldTools } from '../world/model/interaction';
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

function logicalPosition(position: VoxelPosition, minY: number): VoxelPosition {
  return { ...position, y: position.y + minY };
}

export function HomeBasePage({ characterId, content, inventoryOpen, onInventory, onWorld, onChanged }: Props) {
  const [error, setError] = useState('');
  const inventory = useInventory(characterId, setError);
  const refreshInventory = useCallback(async () => {
    await Promise.all([inventory.refresh(), onChanged()]);
  }, [inventory.refresh, onChanged]);
  const base = useHomeBase(characterId, setError, refreshInventory);
  const [selected, setSelected] = useState<HomeBaseBuild>('masonry');
  const [toolId, setToolId] = useState('');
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
  const region = useMemo(() => base.view && base.scene && homeBaseRegion(base.view, clockTime, base.scene.terrain),
    [base.scene, base.view, ripeCount]);
  const terrainAt = useMemo(() => base.scene && base.view && homeBaseTerrainReader(base.scene.terrain, base.view.terrainChanges),
    [base.scene, base.view]);
  const aimed = target && base.view?.objects.find(object => sameVoxel(target, object.position));
  const feature = target && base.view && homeBaseFeatureAt(base.view, target);
  const terrain = target && terrainAt?.(target);
  const tools = worldTools(inventory.view, ['axe', 'pickaxe']).filter(entry => !entry.reserved);
  const tool = tools.find(entry => entry.id === toolId);
  const seconds = aimed?.kind === 'herb' ? Math.max(0, Math.ceil((aimed.readyAt - clockTime) / 1000)) : 0;
  const materials = inventory.view ? backpackStacks(inventory.view) : [];
  const locked = base.busy || base.unconfirmed || transferring;

  const chestHasItems = (inventoryId: string) => inventory.view?.items.some(item => item.inventoryId === inventoryId) ?? false;

  function targetLabel() {
    if (aimed?.kind === 'herb') {
      return seconds > 0 ? `Лекарственная трава · созреет через ${seconds} с` : 'Лекарственная трава · E собрать';
    }
    if (aimed) {
      const build = homeBaseBuilds[aimed.kind];
      const name = `${build.name} · ${aimed.hp ?? build.maxHp}/${build.maxHp}`;
      if (aimed.kind === 'chest') {
        return `${name} · E открыть${tool && !chestHasItems(aimed.inventoryId) ? ' · ЛКМ ударить' : ''}`;
      }
      const supportsChest = base.view?.objects.some(entry => entry.kind === 'chest'
        && sameVoxel(entry.position, { ...aimed.position, y: aimed.position.y + 1 }));
      if (supportsChest) return `${name} · опора сундука`;
      return `${name} · ${tool ? 'ЛКМ ударить' : 'выберите инструмент'}`;
    }
    if (base.view && feature && feature.kind !== 'water') {
      const hp = homeBaseFeatureHp(base.view, feature);
      return `${feature.name} · ${hp}/${feature.maxHp} · ${tool ? 'ЛКМ ударить' : 'выберите инструмент'}`;
    }
    if (terrain) {
      if (terrain.kind === 'treasure') return `${terrain.name} · E или ЛКМ открыть`;
      if (!terrain.maxHp) return terrain.name;
      const instruction = tool?.toolClassId === terrain.preferredToolClassId ? 'ЛКМ копать' : 'выберите кирку';
      return `${terrain.name} · ${terrain.hp}/${terrain.maxHp} · ${instruction}`;
    }
    return '';
  }

  function selectTarget(position: VoxelPosition | null) {
    setTarget(position && base.scene ? logicalPosition(position, base.scene.plot.minY) : null);
  }

  function act({ type, position: renderPosition, player: renderPlayer }: LocalWorldAction) {
    if (!base.view || !base.scene) return;
    const minY = base.scene.plot.minY;
    const position = logicalPosition(renderPosition, minY), player = logicalPosition(renderPlayer, minY);
    if (type === 'build') {
      void base.execute({ type: 'place', kind: selected, position, player });
      return;
    }
    const object = base.view.objects.find(entry => sameVoxel(entry.position, position));
    if (object?.kind === 'chest' && (type === 'use' || !tool || chestHasItems(object.inventoryId))) {
      setError('');
      setChest(object.inventoryId);
      void inventory.refresh().catch(error => setError((error as Error).message));
    } else if (object?.kind === 'herb') {
      void base.execute({ type: 'harvest', position, player });
    } else if (!object && position.y <= 0) {
      const block = terrainAt?.(position);
      if (block?.kind === 'treasure') {
        void base.execute({ type: 'open-treasure', position, player });
      } else if (type === 'hit' && block?.maxHp) {
        if (!tool || tool.toolClassId !== block.preferredToolClassId) {
          setError('Выберите кирку в списке инструментов.');
          return;
        }
        void base.execute({ type: 'hit', position, player, instanceId: tool.id });
      }
    } else if (type === 'hit') {
      const resource = homeBaseFeatureAt(base.view, position);
      if (!object && (!resource || resource.kind === 'water')) return;
      if (!tool) {
        setError('Выберите топор или кирку в списке инструментов.');
        return;
      }
      void base.execute({ type: 'hit', position, player, instanceId: tool.id });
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
        <section>
          <label htmlFor="home-base-tool">Инструмент в руке</label>
          <select id="home-base-tool" value={tool?.id ?? ''} disabled={locked} onChange={event => setToolId(event.target.value)}>
            <option value="">Пустая рука</option>
            {tools.map(entry => <option key={entry.id} value={entry.id}>{entry.name}</option>)}
          </select>
        </section>
      </div>
      <p className="home-base-controls">WASD — движение · ПКМ — поставить · ЛКМ — ударить инструментом · E — использовать</p>
      <p className="home-base-controls">Копайте спуск киркой, оставляя ступени шириной не меньше двух клеток.</p>
      <WorldViewport region={region} position={region.spawn} revision={base.view.revision}
        locked={locked} paused={inventoryOpen || !!chest} targetInfo={targetLabel()} onSelect={selectTarget}
        onInventory={onInventory} onLocalAction={act}/>
    </> : base.loadError
      ? <button className="ghost" onClick={() => void base.load()}>Загрузить базу снова</button>
      : <p role="status">Загрузка базы…</p>}
    {chest && <HomeBaseChest key={chest} inventoryId={chest} view={inventory.view} busy={transferring} error={error}
      onTransfer={transfer} onClose={() => setChest(null)} />}
  </section>;
}
