import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api } from '../api';
import { STATUS_TONE, formatDate } from '../format';
import { navigate } from '../router';
import { ErrorState, Loading } from '../ui';

const ease = [0.16, 1, 0.3, 1] as const;

const listItem = {
  initial: { opacity: 0, y: 16 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.5, ease } },
};

export function OrdersPage() {
  const q = useQuery({ queryKey: ['orders'], queryFn: () => api.orders(1), refetchInterval: 60_000 });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;

  const orders = q.data.data;
  if (orders.length === 0) {
    return (
      <motion.section
        className="empty"
        initial={{ opacity: 0, scale: 0.95 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.5, ease }}
      >
        <div className="empty-icon" aria-hidden>◇</div>
        <h2>Нет заказов</h2>
        <p>Оформите первый заказ — это займёт пару минут.</p>
        <motion.button
          className="btn btn-primary"
          onClick={() => navigate('/new')}
          whileTap={{ scale: 0.97 }}
        >
          Оформить заказ
        </motion.button>
      </motion.section>
    );
  }

  const total = q.data.meta?.pagination?.total ?? orders.length;
  return (
    <section>
      <motion.div
        className="page-head"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease }}
      >
        <div>
          <div className="section-label">Мои заказы</div>
          <h1 className="page-title">{total} {total === 1 ? 'заказ' : 'заказов'}</h1>
        </div>
        <motion.button
          className="btn btn-primary btn-sm"
          onClick={() => navigate('/new')}
          whileTap={{ scale: 0.95 }}
        >
          + Новый
        </motion.button>
      </motion.div>

      <motion.ul
        className="list"
        initial="initial"
        animate="animate"
        transition={{ staggerChildren: 0.07 }}
      >
        {orders.map((o, idx) => {
          const item = o.items[0];
          return (
            <motion.li
              key={o.id}
              variants={listItem}
              custom={idx}
            >
              <motion.button
                className="card order-row"
                onClick={() => navigate(`/orders/${o.orderNumber}`)}
                whileHover={{ borderColor: 'var(--amber)' }}
                whileTap={{ scale: 0.98 }}
              >
                <div className="order-row-head">
                  <span className="mono">#{o.orderNumber}</span>
                  <span className={`badge badge-${STATUS_TONE[o.status]}`}>{o.statusLabel.en}</span>
                </div>
                <div className="order-row-body">
                  {item ? `${item.material} · ${item.color} · ${item.quantity} шт` : 'Заказ'}
                  {o.items.length > 1 ? ` +${o.items.length - 1}` : ''}
                </div>
                <div className="muted small mono">
                  {formatDate(o.createdAt)} · {o.source === 'TELEGRAM' ? 'Telegram' : 'Сайт'}
                </div>
              </motion.button>
            </motion.li>
          );
        })}
      </motion.ul>
    </section>
  );
}
