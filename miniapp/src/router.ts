import { useEffect, useState } from 'react';

export type Route =
  | { name: 'orders' }
  | { name: 'order'; ref: string }
  | { name: 'wallet' };

export function parseHash(hash: string): Route {
  const path = hash.replace(/^#/, '') || '/';
  const order = /^\/orders\/(\d{1,9})\/?$/.exec(path);
  if (order) return { name: 'order', ref: order[1]! };
  if (path.startsWith('/wallet')) return { name: 'wallet' };
  return { name: 'orders' };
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
