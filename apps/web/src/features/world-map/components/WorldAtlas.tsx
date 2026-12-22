import type { WorldMapTarget, WorldMapView } from '@game/core';

export const locationStyles: Record<WorldMapTarget['kind'], { label: string; icon: string }> = {
  expedition: { label: 'Экспедиция', icon: '♣' },
  dungeon: { label: 'Подземелье', icon: '▣' },
  'world-boss': { label: 'Мировой босс', icon: '✦' },
  map: { label: 'Карта', icon: '◇' },
  base: { label: 'Личная база', icon: '⌂' },
};

export function WorldAtlas({ map, selected, active, onSelect }: {
  map: WorldMapView; selected?: string; active?: string; onSelect: (id: string) => void;
}) {
  return <div className="atlas-map" role="group" aria-label="Локации на карте"
    style={{ aspectRatio: `${map.imageWidth} / ${map.imageHeight}` }}>
    <img className="atlas-map-art" src={map.image} alt="" draggable={false} width={map.imageWidth} height={map.imageHeight}/>
    {map.locations.map(location => <button key={location.id} type="button" className={`atlas-pin atlas-kind-${location.kind}`}
      style={{ left: `${location.x / 100}%`, top: `${location.y / 100}%` }}
      aria-label={`${location.name} на карте`} aria-pressed={selected === location.id} onClick={() => onSelect(location.id)}>
      <span className="atlas-pin-icon" aria-hidden="true">{locationStyles[location.kind].icon}</span>
      <span className="atlas-pin-name">{location.name}{active === location.id && <span className="atlas-active-dot" aria-label="Текущая экспедиция"/>}</span>
    </button>)}
  </div>;
}
