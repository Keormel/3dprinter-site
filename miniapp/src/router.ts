import { useEffect, useState } from 'react';

export type Route =
  | { name: 'home' }
  | { name: 'info' }
  | { name: 'new-order' }
  | { name: 'orders' }
  | { name: 'order'; ref: string }
  | { name: 'settings' };

export type TabName = 'home' | 'info' | 'new-order' | 'orders' | 'settings';

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  const order = /^\/orders\/(\d{1,9})\/?$/.exec(path);
  if (order) return { name: 'order', ref: order[1]! };
  if (path === '/orders') return { name: 'orders' };
  if (path === '/new') return { name: 'new-order' };
  if (path === '/info') return { name: 'info' };
  if (path === '/settings') return { name: 'settings' };
  return { name: 'home' };
}

export function routeToTab(name: string): TabName | null {
  if (name === 'home' || name === 'info' || name === 'new-order' || name === 'orders' || name === 'settings') return name;
  if (name === 'order') return 'orders';
  return null;
}

export function useRoute(): Route {
  const [route, setRoute] = useState(() => parseHash(window.location.hash));
  useEffect(() => {
    const onChange = () => setRoute(parseHash(window.location.hash));
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);
  return route;
}

export function navigate(path: string): void {
  window.location.hash = path;
}
