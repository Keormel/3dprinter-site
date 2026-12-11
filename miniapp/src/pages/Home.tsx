import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api } from '../api';
import { navigate } from '../router';

const ease = [0.16, 1, 0.3, 1] as const;

const FEATURES = [
  { icon: '◈', title: 'Точность', desc: 'До 50 микрон разрешение слоя' },
  { icon: '◇', title: '4 материала', desc: 'PLA, PETG, ABS, TPU' },
  { icon: '▣', title: 'Быстро', desc: 'Среднее время — 24 часа' },
];

export function HomePage() {
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.config(), staleTime: 60_000 });

  return (
    <section className="home">
      {/* Hero */}
      <div className="home-hero">
        <motion.div
          className="home-tagline"
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.8, delay: 0.1, ease }}
        >
          Точное производство
        </motion.div>

        <motion.hr
          className="home-rule"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.7, delay: 0.25, ease }}
          style={{ transformOrigin: 'left' }}
        />

        <motion.h1
          className="home-title"
          initial={{ opacity: 0, y: 40 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 1, delay: 0.35, ease }}
        >
          <span className="accent">ВАША ИДЕЯ,</span>
          <br />
          СЛОЙ ЗА СЛОЕМ
        </motion.h1>

        <motion.p
          className="home-subtitle"
          initial={{ opacity: 0, y: 20 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.8, delay: 0.6, ease }}
        >
          Загрузите 3D-модель. Выберите материал. Мы воплотим цифровой дизайн в физический объект.
        </motion.p>
      </div>

      {/* CTA */}
      <motion.div
        className="home-actions"
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.7, delay: 0.8, ease }}
      >
        <motion.button
          className="btn btn-primary btn-lg"
          onClick={() => navigate('/new')}
          disabled={config.data?.acceptingOrders === false}
          whileTap={{ scale: 0.97 }}
        >
          Оформить заказ
        </motion.button>
        {config.data?.acceptingOrders === false && (
          <p className="home-closed">Приём заказов временно приостановлен</p>
        )}
      </motion.div>

      {/* Features */}
      <motion.div
        className="home-features"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 1, duration: 0.6 }}
      >
        {FEATURES.map((f, i) => (
          <motion.div
            key={f.title}
            className="home-feature"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 1.05 + i * 0.1, duration: 0.5, ease }}
          >
            <span className="home-feature-icon">{f.icon}</span>
            <span className="home-feature-title">{f.title}</span>
            <span className="home-feature-desc">{f.desc}</span>
          </motion.div>
        ))}
      </motion.div>
    </section>
  );
}
