import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { signIn } from './api';
import { HomePage } from './pages/Home';
import { InfoPage } from './pages/Info';
import { NewOrderPage } from './pages/NewOrder';
import { OrderDetailPage } from './pages/OrderDetail';
import { OrdersPage } from './pages/Orders';
import { SettingsPage } from './pages/Settings';
import { type Route, navigate, routeToTab, useRoute } from './router';
import { TabBar } from './TabBar';
import { insideTelegram, tg } from './telegram';
import { ErrorState, Loading } from './ui';

const BACK_ROUTES: Record<string, string> = {
  'new-order': '/',
  order: '/orders',
};

const ease = [0.16, 1, 0.3, 1] as const;

const pageVariants = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.5, ease } },
  exit: { opacity: 0, y: -8, transition: { duration: 0.25, ease } },
};

function routeKey(route: Route) {
  return route.name === 'order' ? `order-${route.ref}` : route.name;
}

export function App() {
  const route = useRoute();
  const auth = useQuery({ queryKey: ['session'], queryFn: () => signIn(), retry: false, staleTime: Infinity });
  const activeTab = routeToTab(route.name);

  useEffect(() => {
    if (!tg || !insideTelegram) return;
    const target = BACK_ROUTES[route.name];
    if (target) {
      const back = () => navigate(target);
      tg.BackButton.show();
      tg.BackButton.onClick(back);
      return () => tg!.BackButton.offClick(back);
    }
    tg.BackButton.hide();
  }, [route.name]);

  return (
    <div className="app">
      <div className="noise-overlay" aria-hidden />

      <motion.header
        className="topbar"
        initial={{ y: -60 }}
        animate={{ y: 0 }}
        transition={{ duration: 0.7, ease }}
      >
        <span className="brand" onClick={() => navigate('/')} style={{ cursor: 'pointer' }}>STRATUM</span>
        {auth.data ? (
          <motion.span
            className="topbar-user"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: 0.4, duration: 0.5 }}
          >
            {auth.data.username ? `@${auth.data.username}` : auth.data.firstName}
          </motion.span>
        ) : null}
      </motion.header>

      <main className="content">
        {auth.isPending ? (
          <Loading />
        ) : auth.isError ? (
          <ErrorState error={auth.error} retry={insideTelegram ? () => auth.refetch() : undefined} />
        ) : (
          <AnimatePresence mode="wait">
            <motion.div
              key={routeKey(route)}
              variants={pageVariants}
              initial="initial"
              animate="animate"
              exit="exit"
            >
              {route.name === 'info' ? (
                <InfoPage />
              ) : route.name === 'new-order' ? (
                <NewOrderPage />
              ) : route.name === 'order' ? (
                <OrderDetailPage orderRef={route.ref} />
              ) : route.name === 'orders' ? (
                <OrdersPage />
              ) : route.name === 'settings' ? (
                <SettingsPage />
              ) : (
                <HomePage />
              )}
            </motion.div>
          </AnimatePresence>
        )}
      </main>

      <TabBar active={activeTab} />
    </div>
  );
}
