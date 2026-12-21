import { useState } from 'react';
import { campRecipes, initialWorldCondition, supplyRecipes, type VoxelPosition, type WorldAction, type WorldCondition } from '@game/core';
import { Modal } from '../../../shared/ui/Modal';
import type { useWorldControls } from '../model/useWorldControls';

interface Props {
  condition?: WorldCondition;
  healthBps?: number;
  error: string;
  controls: ReturnType<typeof useWorldControls>;
  onAction: (action: WorldAction) => boolean;
}

export function WorldCamp({ condition = initialWorldCondition(), healthBps = 10000, error, controls, onAction }: Props) {
  const { amount, campfire, controlsLocked, paused, menu, openCamp } = controls;
  const meters = [
    { label: 'Здоровье', value: healthBps / 100 },
    { label: 'Сытость', value: condition.satiety },
    { label: 'Вода', value: condition.hydration },
    { label: 'Выносливость', value: condition.stamina },
  ];
  return <section className="world-camp" aria-label="Припасы и отдых">
    <div className="world-condition">
      {meters.map(({ label, value }) => <div key={label}>
        <span>{label}</span>
        <meter aria-label={label} min={0} max={100} low={15} optimum={100} value={value}/>
        <strong>{Math.round(value)}%</strong>
      </div>)}
      {condition.mealHits > 0 && <small>Сытый поход · ещё {condition.mealHits} ударов с меньшим расходом сил</small>}
    </div>
    <div className="world-camp-buttons">
      {supplyRecipes.map(recipe => {
        const item = recipe.ingredients[0].itemId;
        const hasBenefit = recipe.restores.satiety > 0 && condition.satiety < 100
          || recipe.restores.hydration > 0 && condition.hydration < 100
          || recipe.restores.stamina > 0 && condition.stamina < 100 || recipe.mealHits > condition.mealHits;
        return <button className="ghost" key={recipe.id} disabled={controlsLocked || paused || !amount(item) || !hasBenefit}
          onClick={() => onAction({ type: 'supply', recipeId: recipe.id })}>
          {recipe.name} · {amount(item)}
        </button>;
      })}
      <button className="ghost" disabled={controlsLocked || paused || !campfire} onClick={() => { if (campfire) openCamp(campfire.position); }}
        title={campfire ? undefined : 'Подойдите к костру'}>К костру</button>
    </div>
    {menu === 'camp' && campfire && <WorldCampDialog position={campfire.position} condition={condition} healthBps={healthBps}
      controls={controls} error={error} onAction={onAction}/>}
  </section>;
}

function WorldCampDialog({ position, condition, healthBps = 10000, controls, error, onAction }: Props & { position: VoxelPosition; condition: WorldCondition }) {
  const { itemName, amount, controlsLocked, setMenu } = controls;
  const [tab, setTab] = useState<'craft' | 'rest'>('craft');
  return <Modal title="Костёр" onClose={() => setMenu(null)}>
    <div className="world-camp-buttons world-camp-tabs" role="tablist" aria-label="Действия у костра">
      {(['craft', 'rest'] as const).map(id => <button key={id} id={`camp-tab-${id}`} className={tab === id ? 'primary' : 'ghost'}
        role="tab" aria-selected={tab === id} aria-controls={`camp-panel-${id}`} tabIndex={tab === id ? 0 : -1}
        onKeyDown={event => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
          event.preventDefault();
          const next = event.key === 'Home' ? 'craft' : event.key === 'End' ? 'rest' : id === 'craft' ? 'rest' : 'craft';
          setTab(next);
          document.getElementById(`camp-tab-${next}`)?.focus();
        }}
        onClick={() => setTab(id)}>{id === 'craft' ? 'Крафт' : 'Отдых'}</button>)}
    </div>
    {error && <p role="alert">{error}</p>}
    {tab === 'craft' ? <div id="camp-panel-craft" role="tabpanel" aria-labelledby="camp-tab-craft">
      <div className="world-building-list">{campRecipes.map(recipe => <article key={recipe.id} className="panel">
        <h3>{recipe.name}</h3>
        <p>Получишь {recipe.outputs.map(output => `${itemName(output.itemId)} ×${output.quantity}`).join(', ')}</p>
        {recipe.ingredients.map(cost => <p key={cost.itemId} className={amount(cost.itemId) < cost.quantity ? 'missing' : ''}>
          {itemName(cost.itemId)} · {amount(cost.itemId)} / {cost.quantity}
        </p>)}
        <button disabled={controlsLocked || recipe.ingredients.some(cost => amount(cost.itemId) < cost.quantity)}
          onClick={() => onAction({ type: 'camp', position, recipeId: recipe.id })}>{recipe.name}</button>
      </article>)}</div>
    </div> : <div id="camp-panel-rest" role="tabpanel" aria-labelledby="camp-tab-rest">
      <p>Здоровье · {Math.round(healthBps / 100)}%</p>
      <p>Выносливость · {Math.round(condition.stamina)}%</p>
      <button className="primary" disabled={controlsLocked || (condition.stamina >= 100 && healthBps >= 10000)}
        onClick={() => onAction({ type: 'rest', position })}>Отдохнуть</button>
    </div>}
  </Modal>;
}
