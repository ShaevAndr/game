import { worldSites, type WorldAction, type WorldExpeditionView } from '@game/core';

interface Props {
  view: WorldExpeditionView;
  controlsLocked: boolean;
  isLeader: boolean;
  onAction: (action: WorldAction) => unknown;
}

export function WorldMap({ view, controlsLocked, isLeader, onAction }: Props) {
  const origin = view.map.find(cell => cell.id === view.location?.cellId);
  return <details className="panel world-map-panel" open={!view.region}><summary><span>Карта экспедиции</span><small>{view.region ? 'Покинь участок, чтобы выбрать путь' : 'Выбирай соседние клетки'}</small></summary>
        <div className="world-map" role="group" aria-label="Карта экспедиции" style={{ gridTemplateColumns: `repeat(${Math.max(...view.map.map(cell => cell.x)) + 1}, minmax(0, 1fr))` }}>{[...view.map].sort((a, b) => a.z - b.z || a.x - b.x).map(cell => {
          const current = origin?.id === cell.id;
          const adjacent = !!origin && Math.abs(origin.x - cell.x) + Math.abs(origin.z - cell.z) === 1;
          const site = cell.site && worldSites[cell.site];
          const name = site?.name ?? view.biomes.find(biome => biome.id === cell.biomeId)?.name ?? cell.biomeId;
          const location = `${cell.x + 1}:${cell.z + 1}`;
          const status = current ? 'Войти в участок →' : cell.treasureOpened ? 'Сундук открыт' : location;
          return <button key={cell.id} className={`world-map-cell${site ? ' world-map-site' : ''}${current ? ' current' : ''}`}
            aria-label={`${name}, ${location}${cell.treasureOpened ? ', сундук открыт' : ''}${current ? ', отряд здесь' : ''}`}
            aria-current={current ? 'location' : undefined} disabled={controlsLocked || !isLeader || !!view.region || !current && !adjacent}
            onClick={() => onAction(current ? { type: 'enter' } : { type: 'travel', cellId: cell.id })}>
            <span aria-hidden="true">{current ? '⚑' : site?.icon ?? '♣'}</span><strong>{name}</strong><small>{status}</small></button>;
        })}</div>
        {!isLeader && <p className="hint">Отряд перемещает лидер. Ты войдёшь в участок вместе с ним.</p>}
      </details>;
}
