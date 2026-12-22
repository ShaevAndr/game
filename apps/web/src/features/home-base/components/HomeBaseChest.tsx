import { useState } from 'react';
import type { InventoryView } from '@game/core';
import { ItemIcon } from '../../inventory/components/ItemIcon';
import { Modal } from '../../../shared/ui/Modal';
import { ErrorNotice } from '../../../shared/ui/ErrorNotice';

interface Props {
  inventoryId: string;
  view: InventoryView | null;
  busy: boolean;
  error: string;
  onClose: () => void;
  onTransfer: (instanceId: string, targetInventoryId: string, quantity: number) => void;
}

export function HomeBaseChest({ inventoryId, view, busy, error, onClose, onTransfer }: Props) {
  const [oneAtATime, setOneAtATime] = useState(false);
  const chest = view?.inventories.find(container => container.id === inventoryId);
  const backpack = view?.inventories.find(container => container.primary);

  function contents(containerId: string, destination: string, name: string, capacity: number, label: string) {
    const items = view?.items.filter(item => item.inventoryId === containerId && !item.equippedSlot) ?? [];
    return <section className="home-base-storage-column">
      <h3>{name} <small>{items.length} / {capacity}</small></h3>
      {items.length === 0 && <p>Пусто</p>}
      <ul>{items.map(item => {
        const definition = view?.definitions.find(entry => entry.id === item.itemId);
        return <li key={item.id}>
          {definition && <ItemIcon item={definition}/>}
          <span>{definition?.name ?? item.itemId} × {item.quantity}</span>
          <button disabled={busy} onClick={() => onTransfer(item.id, destination, oneAtATime ? 1 : item.quantity)}>{label}</button>
        </li>;
      })}</ul>
    </section>;
  }

  return <Modal title="Деревянный сундук" wide onClose={onClose}>
    <ErrorNotice message={error}/>
    {chest && backpack ? <>
      <label className="home-base-storage-mode">
        <input type="checkbox" checked={oneAtATime} onChange={event => setOneAtATime(event.target.checked)}/> Перекладывать по одному предмету
      </label>
      <div className="home-base-storage">
        {contents(backpack.id, chest.id, 'Рюкзак', backpack.capacity, 'Положить')}
        {contents(chest.id, backpack.id, 'Сундук', chest.capacity, 'Забрать')}
      </div>
    </> : <p role="status">Загрузка содержимого…</p>}
  </Modal>;
}
