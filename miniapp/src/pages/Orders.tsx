import { useQuery } from '@tanstack/react-query';
import { api } from '../api';
import { STATUS_TONE, formatDate } from '../format';
import { navigate } from '../router';
import { ErrorState, Loading } from '../ui';

export function OrdersPage() {
  const q = useQuery({ queryKey: ['orders'], queryFn: () => api.orders(1), refetchInterval: 60_000 });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;

  const orders = q.data.data;
  if (orders.length === 0) {
    return (
      <section className="empty">
        <div className="empty-icon" aria-hidden>◇</div>
        <h2>No orders yet</h2>
        <p>Create an order in the bot: tap <b>Order 3D Print</b> in the chat menu.</p>
      </section>
    );
  }

  const total = q.data.meta?.pagination?.total ?? orders.length;
  return (
    <section>
      <h1 className="page-title">My Orders <span className="muted">{total}</span></h1>
      <ul className="list">
        {orders.map((o) => {
          const item = o.items[0];
          return (
            <li key={o.id}>
              <button className="card order-row" onClick={() => navigate(`/orders/${o.orderNumber}`)}>
                <div className="order-row-head">
                  <span className="mono">#{o.orderNumber}</span>
                  <span className={`badge badge-${STATUS_TONE[o.status]}`}>{o.statusLabel.en}</span>
                </div>
                <div className="order-row-body">
                  {item ? `${item.material} · ${item.color} · ${item.quantity} pcs` : 'Order'}
                  {o.items.length > 1 ? ` +${o.items.length - 1}` : ''}
                </div>
                <div className="muted small">
                  {formatDate(o.createdAt)} · {o.source === 'TELEGRAM_WEB3' ? 'Telegram' : 'Website'}
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
