import { useQuery } from '@tanstack/react-query';
import { useEffect } from 'react';
import { signIn } from './api';
import { OrderDetailPage } from './pages/OrderDetail';
import { OrdersPage } from './pages/Orders';
import { navigate, useRoute } from './router';
import { insideTelegram, tg } from './telegram';
import { ErrorState, Loading } from './ui';

export function App() {
  const route = useRoute();
  const auth = useQuery({ queryKey: ['session'], queryFn: () => signIn(), retry: false, staleTime: Infinity });

  // Telegram's native back button on nested pages.
  useEffect(() => {
    if (!tg || !insideTelegram) return;
    const back = () => navigate('/orders');
    if (route.name === 'order') {
      tg.BackButton.show();
      tg.BackButton.onClick(back);
    } else {
      tg.BackButton.hide();
    }
    return () => tg!.BackButton.offClick(back);
  }, [route.name]);

  return (
    <div className="app">
      <header className="topbar">
        <span className="brand">STRATUM</span>
        {auth.data ? <span className="muted small">{auth.data.username ? `@${auth.data.username}` : auth.data.firstName}</span> : null}
      </header>

      <main className="content">
        {auth.isPending ? (
          <Loading />
        ) : auth.isError ? (
          <ErrorState error={auth.error} retry={insideTelegram ? () => auth.refetch() : undefined} />
        ) : route.name === 'order' ? (
          <OrderDetailPage orderRef={route.ref} />
        ) : (
          <OrdersPage />
        )}
      </main>
    </div>
  );
}
