import { useState } from 'react';
import { defaultWorldMapId } from '@game/core';
import { ErrorNotice } from '../../shared/ui/ErrorNotice';
import { WorldAtlas } from './components/WorldAtlas';
import { WorldMapDestination } from './components/WorldMapDestination';
import { useWorldMap } from './model/useWorldMap';
import './world-map.css';

interface Props {
  mapId: string;
  characterId: string;
  level?: number;
  onMap: (id?: string) => void;
  onRoom: (id: string) => void;
  onWorld: () => void;
  onBase: () => void;
}

export function WorldMapPage({ mapId, characterId, level, onMap, onRoom, onWorld, onBase }: Props) {
  const { map, expedition, loadError, actionError, busy, enter, clearActionError, reload } = useWorldMap(mapId, characterId);
  const [selectedId, setSelectedId] = useState('');
  const active = expedition?.locationId;
  const selected = map?.locations.find(location => location.id === selectedId)
    ?? map?.locations.find(location => location.id === active) ?? map?.locations[0];
  const select = (id: string) => { setSelectedId(id); clearActionError(); };
  const travel = async (locationId: string) => {
    const result = await enter(locationId);
    if (!result) return;
    switch (result.kind) {
      case 'expedition': onWorld(); break;
      case 'battle': onRoom(result.battleId); break;
      case 'map': onMap(result.mapId); break;
      case 'base': onBase(); break;
    }
  };

  return <section className="atlas" aria-label="Карта мира">
    <header className="atlas-heading">
      <div><h1>{map?.name ?? 'Карта мира'}</h1>{map?.description && <p>{map.description}</p>}</div>
      <div className="atlas-heading-actions">
        {mapId !== defaultWorldMapId && <button className="ghost" onClick={() => onMap()}>← Карта мира</button>}
        {expedition?.worldId && <button className="ghost" onClick={onWorld}>Текущая экспедиция →</button>}
      </div>
    </header>
    <ErrorNotice message={loadError || actionError} onDismiss={actionError ? clearActionError : undefined}/>
    {map ? <div className="atlas-layout">
      <WorldAtlas map={map} selected={selected?.id} active={active} onSelect={select}/>
      {map.locations.length > 0 && <WorldMapDestination locations={map.locations} selected={selected} active={active}
        busy={busy} level={level} onSelect={select} onEnter={id => void travel(id)}/>}
      {map.locations.length === 0 && <p className="panel">На этой карте пока нет открытых локаций.</p>}
    </div> : loadError ? <button className="ghost" onClick={reload}>Загрузить снова</button> : <p role="status">Загрузка карты…</p>}
  </section>;
}
