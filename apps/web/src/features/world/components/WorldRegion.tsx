import { lazy, Suspense } from 'react';
import { campfireBlock, closedTreasureBlock, worldSpecies, type WorldInputFrame } from '@game/core';
import type { useWorld } from '../model/useWorld';
import type { useWorldControls } from '../model/useWorldControls';
import { WorldCamp } from './WorldCamp';
import { WorldLoadout } from './WorldLoadout';
import { WorldInteraction } from './WorldInteraction';
import { WorldSiteNotice } from './WorldSiteNotice';
const Viewport = lazy(() => import('./WorldViewport').then(module => ({ default: module.WorldViewport })));

interface Props {
  world: ReturnType<typeof useWorld>;
  controls: ReturnType<typeof useWorldControls>;
  onInventory: () => void;
}

export function WorldRegion({ world, controls, onInventory }: Props) {
  const { view } = world;
  const { position, controlsLocked, paused, isLeader, blockType, reason, selectedBlock,
    setSelected, hit, fill, canBuild, recipeId } = controls;
  if (!view?.region || !position) return null;
  const { region } = view;
  const hint = blockType?.id === campfireBlock.id ? 'ЛКМ — открыть костёр'
    : reason || (blockType?.id === closedTreasureBlock.id ? 'ЛКМ — открыть сундук' : blockType?.liquid ? 'ПКМ — набрать воду' : 'ЛКМ — бить');
  return <>
        {region.site && <WorldSiteNotice site={region.site} position={position} scale={region.blockSizeMeters}
          treasureOpened={view.map.some(cell => cell.id === region.cellId && cell.treasureOpened)}/>}
        {world.active ? <button onClick={world.fight}>Бой отряда · {world.active.participantIds.includes(world.characterId) ? 'Открыть' : 'Смотреть'}</button> :
          isLeader && world.contact && <button disabled={controlsLocked} onClick={world.fight}>В бой · {worldSpecies[world.contact.kind].name} (E)</button>}
        <Suspense fallback={<div className="world-viewport world-frame world-scene-loading" role="status">Готовим 3D-участок…</div>}><Viewport clock={world.clock} monsters={world.monsters} onFight={world.fight} key={`${view.id}:${view.region.cellId}`} region={view.region} position={position} revision={view.revision} locked={controlsLocked} paused={paused} motion={view.location?.motion ?? null} motionReset={world.motionReset} movementEnabled={controls.movementEnabled}
          targetInfo={`${blockType?.name ?? 'Наведи прицел на объект'} · ${hint}`} targetHp={selectedBlock?.hp ?? null} targetMaxHp={selectedBlock?.maxHp ?? null}
          onSelect={setSelected}
          onHit={hit} onCamp={controls.openCamp} onFill={fill} onBuild={p => { if (!controlsLocked && !paused && canBuild) world.act({ type: 'build', position: p, recipeId }); }} onMove={(frames: WorldInputFrame[]) => isLeader && !controlsLocked && !paused ? world.act({ type: 'move', frames }) : false} onInventory={onInventory}/></Suspense>
        <WorldCamp condition={view.condition} healthBps={view.healthBps} error={world.error} controls={controls} onAction={world.act}/>
        <WorldLoadout controls={controls} onInventory={onInventory}/>
        <details className="world-button-controls"><summary>Кнопочное управление</summary><WorldInteraction world={world} controls={controls}/></details>
  </>;
}
