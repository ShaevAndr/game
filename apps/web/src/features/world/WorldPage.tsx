import type { Party, Content } from '@game/core';
import { useWorld } from './model/useWorld';
import { WorldScreen } from './components/WorldScreen';
import './world.css';
interface Props {
  onRoom: (id: string) => void;
  playerId: string; characterId: string; party: Party | null; partyReady: boolean; partyBusy: boolean; inventoryOpen: boolean; content: Content | null;
  onChanged: () => Promise<void>; onInventory: () => void; onCrafting: () => void; onGathering: () => void;
  onMap: (id?: string) => void;
}
export function WorldPage(props: Props) {
  const world = useWorld(props.playerId, props.characterId, props.party, props.onChanged, props.onRoom);
  return <WorldScreen {...props} world={world}/>;
}
