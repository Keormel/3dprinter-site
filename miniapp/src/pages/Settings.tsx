import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { signIn, api } from '../api';

const ease = [0.16, 1, 0.3, 1] as const;

export function SettingsPage() {
  const auth = useQuery({ queryKey: ['session'], queryFn: () => signIn(), staleTime: Infinity });
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.config(), staleTime: 60_000 });

  const user = auth.data;

  return (
    <section className="settings-page">
      <motion.div
        initial={{ opacity: 0, x: -16 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.6, ease }}
      >
        <div className="section-label">Настройки</div>
        <h1 className="info-heading">Профиль</h1>
      </motion.div>

      {/* Profile */}
      <motion.div
        className="card"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.15, duration: 0.5, ease }}
      >
        <h2 className="card-title">Аккаунт</h2>
        {user ? (
          <dl className="kv">
            <dt>Имя</dt>
            <dd>{user.contact?.name || user.firstName}</dd>
            {user.username && (
              <>
                <dt>Telegram</dt>
                <dd className="mono">@{user.username}</dd>
              </>
            )}
            {user.contact?.email && (
              <>
                <dt>Email</dt>
                <dd>{user.contact.email}</dd>
              </>
            )}
            {user.contact?.phone && (
              <>
                <dt>Телефон</dt>
                <dd className="mono">{user.contact.phone}</dd>
              </>
            )}
          </dl>
        ) : (
          <p className="muted small">Загрузка...</p>
        )}
      </motion.div>

      {/* App info */}
      <motion.div
        className="card"
        initial={{ opacity: 0, y: 16 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25, duration: 0.5, ease }}
      >
        <h2 className="card-title">Приложение</h2>
        <dl className="kv">
          <dt>Версия</dt>
          <dd className="mono">1.0.0</dd>
          <dt>Студия</dt>
          <dd>{config.data?.companyName ?? 'STRATUM'}</dd>
          <dt>Статус</dt>
          <dd>
            {config.data?.acceptingOrders === false ? (
              <span style={{ color: 'var(--ember)' }}>Приём заказов приостановлен</span>
            ) : (
              <span style={{ color: 'var(--teal)' }}>Принимаем заказы</span>
            )}
          </dd>
        </dl>
      </motion.div>

      {/* Support */}
      {config.data?.supportTelegram && (
        <motion.div
          className="card"
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35, duration: 0.5, ease }}
        >
          <h2 className="card-title">Поддержка</h2>
          <p className="info-text" style={{ marginBottom: 12 }}>
            Если у вас есть вопросы или проблемы с заказом, свяжитесь с нами.
          </p>
          <a
            href={`https://t.me/${config.data.supportTelegram}`}
            className="btn btn-ghost"
            target="_blank"
            rel="noopener noreferrer"
            style={{ display: 'inline-block', textDecoration: 'none' }}
          >
            Написать в поддержку
          </a>
        </motion.div>
      )}

      <motion.p
        className="page-footer-hint"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.5, duration: 0.5 }}
      >
        &copy; 2026 STRATUM · Лаборатория 3D-печати
      </motion.p>
    </section>
  );
}
