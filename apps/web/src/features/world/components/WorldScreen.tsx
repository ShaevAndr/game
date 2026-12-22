import { useState } from 'react';
import type { WorldScreenProps } from '../model/world-screen';
import { useWorldControls } from '../model/useWorldControls';
import { WorldEncounterRoster } from './WorldEncounterRoster';
import { WorldHelp } from './WorldHelp';
import { WorldLobby } from './WorldLobby';
import { WorldExpedition } from './WorldExpedition';
import { WorldDeliveries } from './WorldDeliveries';

export function WorldScreen(props: WorldScreenProps) {
  const { world, party, onInventory, onCrafting, onGathering, onMap } = props;
  const [helpOpen, setHelpOpen] = useState(false);
  const controls = useWorldControls(props, helpOpen);
  const { view } = world;
  const problem = world.error || world.inventoryError;
  return <section className="world-screen main-column" aria-label="Мир экспедиции">
    <header className="world-heading"><h2>{view?.destination?.name ?? 'Исследование мира'}</h2>
      <div className="world-links"><button className="ghost" onClick={() => onMap(view?.destination?.mapId)}>← Карта мира</button><button className="ghost" onClick={() => setHelpOpen(true)} aria-haspopup="dialog">Помощь</button><button className="ghost" onClick={onGathering}>Вылазки</button><button className="ghost" onClick={onCrafting}>Крафт</button><button className="ghost" onClick={onInventory}>Инвентарь</button></div>
      <div className="world-status-layer">
        {world.pending ? <div className="world-pending" role="alert"><div><strong>Уточняем результат действия</strong><p>{problem || 'Действие сохранено. Можно безопасно повторить запрос.'}</p></div><button disabled={world.busy} onClick={world.retry}>Повторить действие</button></div>
          : problem && <div className="world-notice error" role="alert"><span>{problem}</span><button className="ghost" disabled={world.busy} onClick={world.refresh}>Обновить</button></div>}
      </div>
    </header>
    {world.choosingRoster && view && world.contact && <WorldEncounterRoster
      key={`${view.id}:${view.partyRevision}:${world.contact.kind}`}
      kind={world.contact.kind} characterId={props.characterId}
      members={(party?.members ?? []).filter(member => view.members.some(entry => entry.membershipId === member.membershipId
        && entry.characterId === member.characterId)).map(member => ({ id: member.characterId, name: member.characterName }))}
      busy={world.busy || world.stale || world.pending || props.partyBusy || party?.revision !== view.partyRevision}
      error={world.error}
      onClose={world.declineRoster} onStart={world.startFight}/>}
    {helpOpen && <WorldHelp onClose={() => setHelpOpen(false)}/>}
    {view ? <WorldExpedition world={world} controls={controls} party={party} onInventory={onInventory}/>
      : <WorldLobby ready={world.ready} locked={controls.controlsLocked} isLeader={controls.isLeader}
        leaderName={controls.leader?.characterName} onStart={world.start}/>}
    <WorldDeliveries world={world} itemName={controls.itemName}/>
  </section>;
}
