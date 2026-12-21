import { worldSpecies, type Species } from '@game/core';
import { useState } from 'react';
import { Modal } from '../../../shared/ui/Modal';

interface Props {
  kind: Species;
  characterId: string;
  members: { id: string; name: string }[];
  busy: boolean;
  error: string;
  onClose: () => void;
  onStart: (participantIds: string[]) => void;
}

export function WorldEncounterRoster({ kind, characterId, members, busy, error, onClose, onStart }: Props) {
  const [selected, setSelected] = useState<string[]>([characterId]);
  return <Modal title={`Участники боя · ${worldSpecies[kind].name}`} onClose={onClose}>
    <p>Выбери, кто вступит в бой вместе с тобой.</p>
    <div className="world-roster" role="group" aria-label="Герои отряда">
      {members.map(({ id, name }) => <label key={id}>
        <input type="checkbox" checked={selected.includes(id)} disabled={busy || id === characterId}
          onChange={event => {
            const checked = event.currentTarget.checked;
            setSelected(current => checked ? [...current, id] : current.filter(value => value !== id));
          }}/>
        <span>{name}{id === characterId && <small>Лидер</small>}</span>
      </label>)}
    </div>
    {error && <p role="alert">{error}</p>}
    <button className="primary" disabled={busy} onClick={() => onStart(selected)}>Начать бой · {selected.length}</button>
  </Modal>;
}
