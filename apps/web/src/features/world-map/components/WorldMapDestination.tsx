import type { WorldMapView } from '@game/core';
import { locationStyles } from './WorldAtlas';

type Destination = WorldMapView['locations'][number];
export function WorldMapDestination({ locations, selected, active, busy, level, onSelect, onEnter }: {
  locations: Destination[]; selected?: Destination; active?: string; busy: boolean; level?: number;
  onSelect: (id: string) => void; onEnter: (id: string) => void;
}) {
  const inaccessible = selected && level !== undefined && level < selected.minimumLevel;
  return <aside className="atlas-destination" aria-label="Выбор места назначения">
    {selected && <article className={`atlas-detail atlas-kind-${selected.kind}`}>
      <img className="atlas-detail-image" src={selected.image} alt=""/>
      <div className="atlas-detail-body">
        <p className="atlas-detail-kind">{locationStyles[selected.kind].label}</p>
        <h2>{selected.name}</h2>
        <p>{selected.description}</p>
        <button className="primary" type="button" disabled={busy || !!inaccessible} onClick={() => onEnter(selected.id)}>
          {busy ? 'Открываем…' : inaccessible ? `Нужен уровень ${selected.minimumLevel}`
            : selected.id === active ? 'Продолжить экспедицию' : 'Отправиться'} <span aria-hidden="true">→</span>
        </button>
      </div>
    </article>}
    <ul className="atlas-list" aria-label="Места">
      {locations.map(location => <li key={location.id}>
        <button type="button" className={`atlas-kind-${location.kind}`} aria-pressed={selected?.id === location.id} onClick={() => onSelect(location.id)}>
          <span className="atlas-list-icon" aria-hidden="true">{locationStyles[location.kind].icon}</span>
          <span className="atlas-list-label">{location.name}<small>{active === location.id ? 'Текущая экспедиция' : locationStyles[location.kind].label}</small></span>
          <span className="atlas-list-arrow" aria-hidden="true">›</span>
        </button>
      </li>)}
    </ul>
  </aside>;
}
