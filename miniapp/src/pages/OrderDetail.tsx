import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api } from '../api';
import { POST_PROCESSING_LABELS, QUALITY_LABELS, STATUS_TONE, fileSize, formatDate, formatDateTime } from '../format';
import { ErrorState, Loading } from '../ui';

const ease = [0.16, 1, 0.3, 1] as const;

const cardVariant = {
  initial: { opacity: 0, y: 20 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.5, ease } },
};

export function OrderDetailPage({ orderRef }: { orderRef: string }) {
  const q = useQuery({ queryKey: ['order', orderRef], queryFn: () => api.order(orderRef), refetchInterval: 30_000 });

  if (q.isPending) return <Loading />;
  if (q.isError) return <ErrorState error={q.error} retry={() => q.refetch()} />;
  const o = q.data;
  const cancelled = o.status === 'CANCELLED';

  return (
    <section>
      <motion.div
        className="detail-head"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease }}
      >
        <div>
          <div className="section-label">Заказ</div>
          <h1 className="page-title mono">#{o.orderNumber}</h1>
        </div>
        <motion.span
          className={`badge badge-${STATUS_TONE[o.status]}`}
          initial={{ opacity: 0, scale: 0.8 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ delay: 0.2, duration: 0.4, ease }}
        >
          {o.statusLabel.en}
        </motion.span>
      </motion.div>

      <motion.p
        className="muted small mono"
        style={{ marginBottom: 20 }}
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.15, duration: 0.4 }}
      >
        {formatDate(o.createdAt)} · {o.source === 'TELEGRAM' ? 'Telegram' : 'Сайт'}
      </motion.p>

      <motion.div
        className="card"
        variants={cardVariant}
        initial="initial"
        animate="animate"
        transition={{ delay: 0.1 }}
      >
        <h2 className="card-title">Отслеживание</h2>
        <ol className="timeline">
          {o.timeline.map((step, idx) => {
            const at = o.history.find((h) => h.status === step.status)?.at;
            return (
              <motion.li
                key={step.status}
                className={`step step-${step.state}`}
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                transition={{ delay: 0.2 + idx * 0.08, duration: 0.4, ease }}
              >
                <motion.span
                  className="dot"
                  aria-hidden
                  initial={{ scale: 0 }}
                  animate={{ scale: 1 }}
                  transition={{ delay: 0.25 + idx * 0.08, duration: 0.3, type: 'spring', stiffness: 400, damping: 25 }}
                />
                <div>
                  <div className="step-label">{step.label.en}</div>
                  {at && step.state !== 'pending' ? <div className="muted small mono">{formatDateTime(at)}</div> : null}
                </div>
              </motion.li>
            );
          })}
          {cancelled ? (
            <motion.li
              className="step step-cancelled"
              initial={{ opacity: 0, x: -12 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.2 + o.timeline.length * 0.08, duration: 0.4, ease }}
            >
              <motion.span
                className="dot"
                aria-hidden
                initial={{ scale: 0 }}
                animate={{ scale: 1 }}
                transition={{ delay: 0.25 + o.timeline.length * 0.08, duration: 0.3, type: 'spring', stiffness: 400, damping: 25 }}
              />
              <div>
                <div className="step-label">Отменён</div>
                {o.history.at(-1) ? <div className="muted small mono">{formatDateTime(o.history.at(-1)!.at)}</div> : null}
              </div>
            </motion.li>
          ) : null}
        </ol>
      </motion.div>

      <motion.div
        className="card"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.25, duration: 0.5, ease }}
      >
        <h2 className="card-title">Параметры печати</h2>
        {o.items.map((i, idx) => (
          <dl key={idx} className="kv">
            <dt>Материал</dt><dd>{i.material}</dd>
            <dt>Цвет</dt><dd>{i.color}</dd>
            <dt>Количество</dt><dd>{i.quantity}</dd>
            <dt>Качество</dt><dd>{QUALITY_LABELS[i.printQuality] ?? i.printQuality} · {i.layerHeight} мм</dd>
            <dt>Заполнение</dt><dd>{i.infillPercentage}%</dd>
            {i.postProcessing.length ? (
              <>
                <dt>Постобработка</dt>
                <dd>{i.postProcessing.map((p) => POST_PROCESSING_LABELS[p] ?? p).join(', ')}</dd>
              </>
            ) : null}
          </dl>
        ))}
      </motion.div>

      {o.files.length ? (
        <motion.div
          className="card"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.35, duration: 0.5, ease }}
        >
          <h2 className="card-title">Файлы</h2>
          <ul className="files">
            {o.files.map((f, i) => (
              <li key={i}>
                <span className="mono small">{f.name}</span>
                <span className="muted small mono">{fileSize(f.size)}</span>
              </li>
            ))}
          </ul>
        </motion.div>
      ) : null}

      {o.comment ? (
        <motion.div
          className="card"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.5, ease }}
        >
          <h2 className="card-title">Ваш комментарий</h2>
          <p className="pre" style={{ color: 'var(--mist)', fontSize: '0.88rem' }}>{o.comment}</p>
        </motion.div>
      ) : null}

      <motion.p
        className="page-footer-hint"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.6, duration: 0.5 }}
      >
        Наша команда проверит модель и свяжется с вами в Telegram
      </motion.p>
    </section>
  );
}
