import { useQuery } from '@tanstack/react-query';
import { motion } from 'framer-motion';
import { api, type Material } from '../api';

const ease = [0.16, 1, 0.3, 1] as const;

const STEPS = [
  { num: '01', title: 'Загрузка модели', desc: 'Загрузите файл STL, OBJ или 3MF. Мы проанализируем геометрию и пригодность к печати.', detail: 'Макс. 150МБ' },
  { num: '02', title: 'Настройка параметров', desc: 'Выберите материал, цвет и количество. Укажите качество и постобработку.', detail: '4 материала · 10+ цветов' },
  { num: '03', title: 'Расчёт стоимости', desc: 'Наш специалист рассчитает точную стоимость и сроки выполнения.', detail: 'Индивидуальный расчёт' },
  { num: '04', title: 'Производство', desc: 'После согласования деталей запускаем печать на промышленном оборудовании.', detail: 'Контроль качества' },
  { num: '05', title: 'Получение', desc: 'Готовое изделие проходит контроль и доставляется. Отслеживайте статус на каждом этапе.', detail: '3–7 рабочих дней' },
];

const STATS = [
  { value: '12K+', label: 'Деталей' },
  { value: '50мкм', label: 'Точность' },
  { value: '98%', label: 'Успех' },
  { value: '24ч', label: 'Среднее время' },
];

function MaterialCard({ m, idx }: { m: Material; idx: number }) {
  return (
    <motion.div
      className="info-material-card"
      initial={{ opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ delay: 0.3 + idx * 0.08, duration: 0.5, ease }}
    >
      <div className="info-material-name">{m.name}</div>
      {m.description && <div className="info-material-desc">{m.description}</div>}
      <div className="info-material-colors">
        {m.colors.filter((c) => c.available).map((c) => (
          <span
            key={c.code}
            className="info-color-dot"
            style={{ background: c.hex ?? 'var(--stone)' }}
            title={c.name}
          />
        ))}
      </div>
    </motion.div>
  );
}

export function InfoPage() {
  const materials = useQuery<Material[]>({ queryKey: ['materials'], queryFn: () => api.materials(), staleTime: 60_000 });
  const config = useQuery({ queryKey: ['config'], queryFn: () => api.config(), staleTime: 60_000 });

  return (
    <section className="info-page">
      {/* About */}
      <motion.div
        initial={{ opacity: 0, x: -16 }}
        animate={{ opacity: 1, x: 0 }}
        transition={{ duration: 0.6, ease }}
      >
        <div className="section-label">О нас</div>
        <h1 className="info-heading">
          Лаборатория <span className="accent">3D-печати</span>
        </h1>
        <motion.hr
          className="home-rule"
          initial={{ scaleX: 0 }}
          animate={{ scaleX: 1 }}
          transition={{ duration: 0.6, delay: 0.2, ease }}
          style={{ transformOrigin: 'left' }}
        />
      </motion.div>

      <motion.p
        className="info-text"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.5, ease }}
      >
        STRATUM — студия аддитивного производства. Мы воплощаем цифровые дизайны в физические объекты с точностью до долей миллиметра. Работаем с FDM-технологией на промышленном оборудовании.
      </motion.p>

      {/* Stats */}
      <motion.div
        className="info-stats"
        initial={{ opacity: 0, y: 12 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.3, duration: 0.5, ease }}
      >
        {STATS.map((s, i) => (
          <motion.div
            key={s.label}
            className="info-stat"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ delay: 0.35 + i * 0.08, duration: 0.5, ease }}
          >
            <span className="info-stat-value">{s.value}</span>
            <span className="info-stat-label">{s.label}</span>
          </motion.div>
        ))}
      </motion.div>

      {/* Process */}
      <div className="info-section">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.4, duration: 0.5 }}
        >
          <div className="section-label">Как это работает</div>
          <h2 className="info-subheading">От файла к <span className="accent">изделию</span></h2>
        </motion.div>

        <div className="info-steps">
          {STEPS.map((s, i) => (
            <motion.div
              key={s.num}
              className="info-step"
              initial={{ opacity: 0, x: i % 2 === 0 ? -20 : 20 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: 0.45 + i * 0.08, duration: 0.5, ease }}
            >
              <div className="info-step-num">{s.num}</div>
              <div className="info-step-body">
                <div className="info-step-title">{s.title}</div>
                <div className="info-step-desc">{s.desc}</div>
                <div className="info-step-detail">{s.detail}</div>
              </div>
            </motion.div>
          ))}
        </div>
      </div>

      {/* Materials */}
      <div className="info-section">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.3, duration: 0.5 }}
        >
          <div className="section-label">Материалы</div>
          <h2 className="info-subheading">Выберите <span className="accent">материал</span></h2>
        </motion.div>

        {materials.data ? (
          <div className="info-materials-grid">
            {materials.data.map((m, i) => (
              <MaterialCard key={m.slug} m={m} idx={i} />
            ))}
          </div>
        ) : materials.isPending ? (
          <div className="muted small">Загрузка...</div>
        ) : null}
      </div>

      {/* Contacts */}
      <div className="info-section">
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          transition={{ delay: 0.3, duration: 0.5 }}
        >
          <div className="section-label">Контакты</div>
          <h2 className="info-subheading">Свяжитесь <span className="accent">с нами</span></h2>
        </motion.div>

        <motion.div
          className="info-contacts"
          initial={{ opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ delay: 0.4, duration: 0.5, ease }}
        >
          <div className="card">
            <dl className="kv">
              <dt>Компания</dt>
              <dd>{config.data?.companyName ?? 'STRATUM'}</dd>
              {config.data?.supportTelegram && (
                <>
                  <dt>Telegram</dt>
                  <dd><a href={`https://t.me/${config.data.supportTelegram}`}>@{config.data.supportTelegram}</a></dd>
                </>
              )}
              <dt>Форматы</dt>
              <dd className="mono small">STL, OBJ, 3MF, STEP</dd>
              <dt>Макс. файл</dt>
              <dd>{config.data?.maxFileSizeMb ?? 150} МБ</dd>
            </dl>
          </div>
        </motion.div>
      </div>

      <motion.p
        className="page-footer-hint"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: 0.6, duration: 0.5 }}
      >
        &copy; 2026 STRATUM · Лаборатория 3D-печати
      </motion.p>
    </section>
  );
}
