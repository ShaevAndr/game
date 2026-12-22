import { worldSites, type WorldPosition, type WorldView } from '@game/core';

interface Props {
  site: NonNullable<NonNullable<WorldView['region']>['site']>;
  position: WorldPosition;
  scale: number;
  treasureOpened: boolean;
}

export function WorldSiteNotice({ site, position, scale, treasureOpened }: Props) {
  const { icon, name } = worldSites[site.kind];
  const dx = site.approach.x + .5 - position.x;
  const dz = site.approach.z + .5 - position.z;
  const metres = Math.round(Math.hypot(dx, dz) * scale);
  const direction = Math.abs(dx) >= Math.abs(dz) ? dx < 0 ? 'на запад' : 'на восток' : dz < 0 ? 'на север' : 'на юг';
  return <section className="world-site-notice">
    <strong><span aria-hidden="true">{icon}</span> {name}</strong>
    <p>{treasureOpened ? 'Сундук открыт' : metres <= 2 ? 'Вход рядом' : `До входа ${metres} м ${direction}`}</p>
  </section>;
}
