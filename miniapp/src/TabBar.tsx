import { type ReactNode } from 'react';
import { motion } from 'framer-motion';
import { type TabName, navigate } from './router';

interface Tab {
  name: TabName;
  label: string;
  path: string;
  icon: (active: boolean) => ReactNode;
}

const s = (active: boolean) => active ? 'var(--amber)' : 'var(--fog)';

const TABS: Tab[] = [
  {
    name: 'home',
    label: 'Главная',
    path: '/',
    icon: (a) => (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={s(a)} strokeWidth="1.8" strokeLinecap="square">
        <path d="M3 10.5L12 3l9 7.5V21H15v-6H9v6H3z" />
      </svg>
    ),
  },
  {
    name: 'info',
    label: 'Информация',
    path: '/info',
    icon: (a) => (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={s(a)} strokeWidth="1.8" strokeLinecap="square">
        <circle cx="12" cy="12" r="9" />
        <line x1="12" y1="11" x2="12" y2="17" />
        <line x1="12" y1="8" x2="12" y2="8" strokeWidth="2.5" />
      </svg>
    ),
  },
  {
    name: 'new-order',
    label: 'Заказ',
    path: '/new',
    icon: (a) => (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={s(a)} strokeWidth="1.8" strokeLinecap="square">
        <rect x="3" y="3" width="18" height="18" />
        <line x1="12" y1="8" x2="12" y2="16" />
        <line x1="8" y1="12" x2="16" y2="12" />
      </svg>
    ),
  },
  {
    name: 'orders',
    label: 'Заказы',
    path: '/orders',
    icon: (a) => (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={s(a)} strokeWidth="1.8" strokeLinecap="square">
        <path d="M3 6h18M3 12h18M3 18h12" />
      </svg>
    ),
  },
  {
    name: 'settings',
    label: 'Настройки',
    path: '/settings',
    icon: (a) => (
      <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={s(a)} strokeWidth="1.8" strokeLinecap="square">
        <circle cx="12" cy="12" r="3" />
        <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z" />
      </svg>
    ),
  },
];

export function TabBar({ active }: { active: TabName | null }) {
  return (
    <motion.nav
      className="tabbar"
      initial={{ y: 60 }}
      animate={{ y: 0 }}
      transition={{ duration: 0.5, delay: 0.2, ease: [0.16, 1, 0.3, 1] }}
    >
      {TABS.map((tab) => {
        const isActive = tab.name === active;
        return (
          <button
            key={tab.name}
            className={`tabbar-item ${isActive ? 'tabbar-active' : ''}`}
            onClick={() => navigate(tab.path)}
            aria-label={tab.label}
          >
            <span className="tabbar-icon">{tab.icon(isActive)}</span>
            <span className="tabbar-label">{tab.label}</span>
            {isActive && (
              <motion.span
                className="tabbar-indicator"
                layoutId="tab-indicator"
                transition={{ type: 'spring', stiffness: 400, damping: 35 }}
              />
            )}
          </button>
        );
      })}
    </motion.nav>
  );
}
