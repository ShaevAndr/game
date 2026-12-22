import { useCallback, useEffect, useState } from 'react';

const screens = ['world', 'base', 'gathering', 'skills', 'inventory', 'crafting', 'attributes'] as const;
export type GameScreen = 'arena' | typeof screens[number];

function readRoute() {
  const hash = location.hash.slice(1);
  const screen = screens.find(candidate => candidate === hash) ?? (hash === 'equipment' ? 'inventory' : 'arena');
  return { screen, roomId: screen === 'arena' ? hash : '' } as const;
}

export function useNavigation() {
  const [route, setRoute] = useState(readRoute);
  useEffect(() => {
    const change = () => setRoute(readRoute());
    window.addEventListener('hashchange', change);
    return () => window.removeEventListener('hashchange', change);
  }, []);
  const openRoom = useCallback((id: string) => { location.hash = id; setRoute({ screen: 'arena', roomId: id }); }, []);
  const openScreen = useCallback((screen: GameScreen) => {
    location.hash = screen === 'arena' ? '' : screen;
    setRoute({ screen, roomId: '' });
  }, []);
  return { ...route, openRoom, openScreen };
}
