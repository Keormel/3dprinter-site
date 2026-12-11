import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { api, uploadFile, type Material, type MaterialColor, type ShopConfig, ApiError } from '../api';
import { QUALITY_LABELS, POST_PROCESSING_LABELS, fileSize } from '../format';
import { navigate } from '../router';
import { haptic, confirmDialog } from '../telegram';
import { ErrorState, Loading } from '../ui';

type Step = 'upload' | 'material' | 'color' | 'config' | 'review';

const STEPS: Step[] = ['upload', 'material', 'color', 'config', 'review'];
const STEP_LABELS: Record<Step, string> = {
  upload: 'Файл',
  material: 'Материал',
  color: 'Цвет',
  config: 'Настройки',
  review: 'Обзор',
};

const QUALITY_OPTIONS = ['DRAFT', 'STANDARD', 'HIGH', 'ULTRA'] as const;
const INFILL_PRESETS = [10, 20, 40, 60, 100];
const QUANTITY_PRESETS = [1, 2, 3, 5, 10];
const PP_OPTIONS = Object.entries(POST_PROCESSING_LABELS);

const ease = [0.16, 1, 0.3, 1] as const;

const stepVariants = {
  initial: { opacity: 0, x: 30 },
  animate: { opacity: 1, x: 0, transition: { duration: 0.45, ease } },
  exit: { opacity: 0, x: -20, transition: { duration: 0.2, ease } },
};

const staggerContainer = {
  animate: { transition: { staggerChildren: 0.06 } },
};

const staggerItem = {
  initial: { opacity: 0, y: 12 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.4, ease } },
};

interface Draft {
  file?: { uploadId: string; uploadToken: string; name: string; size: number };
  material?: Material;
  color?: MaterialColor;
  quantity: number;
  printQuality: string;
  infillPercentage: number;
  postProcessing: string[];
  comment: string;
}

function initialDraft(): Draft {
  return { quantity: 1, printQuality: 'STANDARD', infillPercentage: 20, postProcessing: [], comment: '' };
}

export function NewOrderPage() {
  const [step, setStep] = useState<Step>('upload');
  const [draft, setDraft] = useState<Draft>(initialDraft);
  const [uploading, setUploading] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [customQty, setCustomQty] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const queryClient = useQueryClient();

  const config = useQuery<ShopConfig>({ queryKey: ['config'], queryFn: () => api.config(), staleTime: 60_000 });
  const materials = useQuery<Material[]>({ queryKey: ['materials'], queryFn: () => api.materials(), staleTime: 60_000 });

  const stepIndex = STEPS.indexOf(step);

  const goBack = useCallback(async () => {
    if (stepIndex === 0) {
      if (draft.file) {
        const ok = await confirmDialog('Отменить заказ?');
        if (!ok) return;
      }
      navigate('/');
    } else {
      setStep(STEPS[stepIndex - 1]!);
    }
  }, [stepIndex, draft.file]);

  const goNext = useCallback(() => {
    if (stepIndex < STEPS.length - 1) setStep(STEPS[stepIndex + 1]!);
  }, [stepIndex]);

  const handleFileSelect = useCallback(async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setUploading(true);
    try {
      const result = await uploadFile(file);
      setDraft((d) => ({ ...d, file: result }));
      haptic('success');
      goNext();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Ошибка загрузки. Попробуйте снова.');
      haptic('error');
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = '';
    }
  }, [goNext]);

  const selectMaterial = useCallback((m: Material) => {
    haptic('select');
    setDraft((d) => {
      const sameMaterial = d.material?.slug === m.slug;
      return { ...d, material: m, color: sameMaterial ? d.color : undefined };
    });
    setStep('color');
  }, []);

  const selectColor = useCallback((c: MaterialColor) => {
    haptic('select');
    setDraft((d) => ({ ...d, color: c }));
    setStep('config');
  }, []);

  const handleSubmit = useCallback(async () => {
    if (!draft.file || !draft.material || !draft.color) return;
    setSubmitting(true);
    setError(null);
    try {
      const result = await api.createOrder({
        items: [{
          materialId: draft.material.slug,
          color: draft.color.code,
          quantity: draft.quantity,
          printQuality: draft.printQuality,
          infillPercentage: draft.infillPercentage,
          postProcessing: draft.postProcessing,
        }],
        files: [{ uploadId: draft.file.uploadId, uploadToken: draft.file.uploadToken }],
        comment: draft.comment || undefined,
      });
      haptic('success');
      queryClient.invalidateQueries({ queryKey: ['orders'] });
      navigate(`/orders/${result.orderNumber}`);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Не удалось отправить заказ. Попробуйте снова.');
      haptic('error');
    } finally {
      setSubmitting(false);
    }
  }, [draft, queryClient]);

  if (config.isPending || materials.isPending) return <Loading />;
  if (config.isError) return <ErrorState error={config.error} retry={() => config.refetch()} />;
  if (materials.isError) return <ErrorState error={materials.error} retry={() => materials.refetch()} />;

  if (!config.data.acceptingOrders) {
    return (
      <section className="center-box">
        <p>Приём заказов временно приостановлен.</p>
        <button className="btn btn-ghost" onClick={() => navigate('/')}>Назад</button>
      </section>
    );
  }

  const allowedExt = config.data.allowedExtensions.map((e) => `.${e}`).join(',');

  return (
    <section className="order-flow">
      {/* Progress bar */}
      <motion.div
        className="flow-progress"
        initial={{ opacity: 0, y: -10 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.5, ease }}
      >
        {STEPS.map((s, i) => (
          <div key={s} className={`flow-dot ${i < stepIndex ? 'done' : i === stepIndex ? 'active' : ''}`}>
            <motion.span
              className="flow-dot-bar"
              animate={{
                scaleX: i <= stepIndex ? 1 : 0.3,
                opacity: i <= stepIndex ? 1 : 0.4,
              }}
              transition={{ duration: 0.4, ease }}
              style={{ transformOrigin: 'left' }}
            />
            <span className="flow-dot-label">{STEP_LABELS[s]}</span>
          </div>
        ))}
      </motion.div>

      <AnimatePresence mode="wait">
        {error && (
          <motion.div
            key="error"
            className="flow-error"
            initial={{ opacity: 0, height: 0, marginBottom: 0 }}
            animate={{ opacity: 1, height: 'auto', marginBottom: 20 }}
            exit={{ opacity: 0, height: 0, marginBottom: 0 }}
            transition={{ duration: 0.3 }}
          >
            {error}
          </motion.div>
        )}
      </AnimatePresence>

      <AnimatePresence mode="wait">
        {/* ── Step: Upload ── */}
        {step === 'upload' && (
          <motion.div key="upload" className="flow-step" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <motion.div className="section-label" initial={{ opacity: 0, x: -16 }} animate={{ opacity: 1, x: 0 }} transition={{ duration: 0.5, ease }}>
              Шаг 01
            </motion.div>
            <motion.h2
              className="flow-step-header"
              initial={{ opacity: 0, y: 20 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.6, delay: 0.1, ease }}
            >
              Загрузите <span style={{ color: 'var(--amber)' }}>3D-модель</span>
            </motion.h2>
            <motion.p
              className="flow-step-hint"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.2, duration: 0.4 }}
            >
              {config.data.allowedExtensions.map((e) => e.toUpperCase()).join(', ')} · до {config.data.maxFileSizeMb} МБ
            </motion.p>

            <AnimatePresence>
              {draft.file && (
                <motion.div
                  className="file-card"
                  initial={{ opacity: 0, scale: 0.95 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ duration: 0.3, ease }}
                >
                  <span className="file-card-name">{draft.file.name}</span>
                  <span className="file-card-size">{fileSize(draft.file.size)}</span>
                </motion.div>
              )}
            </AnimatePresence>

            <input
              ref={fileRef}
              type="file"
              accept={allowedExt}
              onChange={handleFileSelect}
              className="file-input-hidden"
              disabled={uploading}
            />

            <motion.div
              className="upload-zone"
              onClick={() => !uploading && fileRef.current?.click()}
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.25, duration: 0.5, ease }}
              whileTap={{ scale: 0.98 }}
            >
              <motion.div
                className="upload-zone-icon"
                animate={uploading ? { y: [0, -6, 0] } : {}}
                transition={uploading ? { duration: 1, repeat: Infinity, ease: 'easeInOut' } : {}}
              >
                ↑
              </motion.div>
              <div className="upload-zone-text">
                {uploading ? 'Загрузка...' : draft.file ? (
                  <span className="accent">Заменить файл</span>
                ) : (
                  <><span className="accent">Нажмите для загрузки</span> файла</>
                )}
              </div>
              <div className="upload-zone-hint">STL · OBJ · 3MF · STEP</div>
            </motion.div>

            <AnimatePresence>
              {draft.file && (
                <motion.button
                  className="btn btn-primary btn-lg"
                  onClick={goNext}
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: 12 }}
                  transition={{ duration: 0.3, ease }}
                  whileTap={{ scale: 0.97 }}
                >
                  Продолжить
                </motion.button>
              )}
            </AnimatePresence>
          </motion.div>
        )}

        {/* ── Step: Material ── */}
        {step === 'material' && (
          <motion.div key="material" className="flow-step" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <div className="section-label">Шаг 02</div>
            <h2 className="flow-step-header">Выберите <span style={{ color: 'var(--amber)' }}>материал</span></h2>
            {materials.data.length === 0 ? (
              <p className="muted">Нет доступных материалов.</p>
            ) : (
              <motion.div className="chip-grid" variants={staggerContainer} initial="initial" animate="animate">
                {materials.data.map((m) => (
                  <motion.button
                    key={m.slug}
                    className={`chip ${draft.material?.slug === m.slug ? 'chip-active' : ''}`}
                    onClick={() => selectMaterial(m)}
                    variants={staggerItem}
                    whileTap={{ scale: 0.96 }}
                  >
                    <span className="chip-name">{m.name}</span>
                    {m.description && <span className="chip-desc">{m.description}</span>}
                  </motion.button>
                ))}
              </motion.div>
            )}
            <motion.button
              className="btn btn-ghost"
              onClick={goBack}
              whileTap={{ scale: 0.97 }}
            >
              Назад
            </motion.button>
          </motion.div>
        )}

        {/* ── Step: Color ── */}
        {step === 'color' && (
          <motion.div key="color" className="flow-step" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <div className="section-label">Шаг 03 · {draft.material?.name}</div>
            <h2 className="flow-step-header">Выберите <span style={{ color: 'var(--amber)' }}>цвет</span></h2>
            <motion.div className="color-grid" variants={staggerContainer} initial="initial" animate="animate">
              {(draft.material?.colors ?? []).filter((c) => c.available).map((c) => (
                <motion.button
                  key={c.code}
                  className={`color-chip ${draft.color?.code === c.code ? 'color-active' : ''}`}
                  onClick={() => selectColor(c)}
                  variants={staggerItem}
                  whileTap={{ scale: 0.94 }}
                >
                  {c.hex && (
                    <motion.span
                      className="color-swatch"
                      style={{ background: c.hex }}
                      layoutId={`swatch-${c.code}`}
                    />
                  )}
                  <span className="color-chip-name">{c.name}</span>
                </motion.button>
              ))}
            </motion.div>
            <motion.button className="btn btn-ghost" onClick={goBack} whileTap={{ scale: 0.97 }}>
              Назад
            </motion.button>
          </motion.div>
        )}

        {/* ── Step: Config ── */}
        {step === 'config' && (
          <motion.div key="config" className="flow-step" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <div className="section-label">Шаг 04</div>
            <h2 className="flow-step-header">Параметры <span style={{ color: 'var(--amber)' }}>печати</span></h2>

            <motion.div className="config-section" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.1, duration: 0.4, ease }}>
              <label className="config-label">Количество</label>
              <div className="chip-row">
                {QUANTITY_PRESETS.map((q) => (
                  <motion.button
                    key={q}
                    className={`mini-chip ${!customQty && draft.quantity === q ? 'chip-active' : ''}`}
                    onClick={() => { setCustomQty(false); setDraft((d) => ({ ...d, quantity: q })); }}
                    whileTap={{ scale: 0.93 }}
                  >
                    {q}
                  </motion.button>
                ))}
                <motion.button
                  className={`mini-chip ${customQty ? 'chip-active' : ''}`}
                  onClick={() => setCustomQty(true)}
                  whileTap={{ scale: 0.93 }}
                >
                  ...
                </motion.button>
              </div>
              <AnimatePresence>
                {customQty && (
                  <motion.input
                    type="number"
                    className="input-field"
                    min={1}
                    max={config.data.maxQuantityPerItem}
                    value={draft.quantity}
                    onChange={(e) => setDraft((d) => ({ ...d, quantity: Math.max(1, Math.min(config.data!.maxQuantityPerItem, Number(e.target.value) || 1)) }))}
                    initial={{ opacity: 0, height: 0 }}
                    animate={{ opacity: 1, height: 'auto' }}
                    exit={{ opacity: 0, height: 0 }}
                    transition={{ duration: 0.25 }}
                  />
                )}
              </AnimatePresence>
            </motion.div>

            <motion.div className="config-section" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.18, duration: 0.4, ease }}>
              <label className="config-label">Качество</label>
              <div className="chip-row">
                {QUALITY_OPTIONS.map((q) => (
                  <motion.button
                    key={q}
                    className={`mini-chip ${draft.printQuality === q ? 'chip-active' : ''}`}
                    onClick={() => setDraft((d) => ({ ...d, printQuality: q }))}
                    whileTap={{ scale: 0.93 }}
                  >
                    {QUALITY_LABELS[q] ?? q}
                  </motion.button>
                ))}
              </div>
            </motion.div>

            <motion.div className="config-section" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.26, duration: 0.4, ease }}>
              <label className="config-label">Заполнение</label>
              <div className="chip-row">
                {INFILL_PRESETS.map((i) => (
                  <motion.button
                    key={i}
                    className={`mini-chip ${draft.infillPercentage === i ? 'chip-active' : ''}`}
                    onClick={() => setDraft((d) => ({ ...d, infillPercentage: i }))}
                    whileTap={{ scale: 0.93 }}
                  >
                    {i}%
                  </motion.button>
                ))}
              </div>
            </motion.div>

            <motion.div className="config-section" initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.34, duration: 0.4, ease }}>
              <label className="config-label">Постобработка</label>
              <div className="chip-row chip-row-wrap">
                {PP_OPTIONS.map(([code, label]) => (
                  <motion.button
                    key={code}
                    className={`mini-chip ${draft.postProcessing.includes(code) ? 'chip-active' : ''}`}
                    onClick={() =>
                      setDraft((d) => ({
                        ...d,
                        postProcessing: d.postProcessing.includes(code)
                          ? d.postProcessing.filter((p) => p !== code)
                          : [...d.postProcessing, code],
                      }))
                    }
                    whileTap={{ scale: 0.93 }}
                  >
                    {label}
                  </motion.button>
                ))}
              </div>
            </motion.div>

            <motion.div
              className="flow-buttons"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.42, duration: 0.4, ease }}
            >
              <motion.button className="btn btn-ghost" onClick={goBack} whileTap={{ scale: 0.97 }}>Назад</motion.button>
              <motion.button className="btn btn-primary" onClick={goNext} whileTap={{ scale: 0.97 }}>Продолжить</motion.button>
            </motion.div>
          </motion.div>
        )}

        {/* ── Step: Review ── */}
        {step === 'review' && (
          <motion.div key="review" className="flow-step" variants={stepVariants} initial="initial" animate="animate" exit="exit">
            <div className="section-label">Шаг 05</div>
            <h2 className="flow-step-header">Проверьте <span style={{ color: 'var(--amber)' }}>заявку</span></h2>

            <motion.div
              className="review-card"
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.1, duration: 0.5, ease }}
            >
              <div className="review-card-header">Ваша заявка</div>
              <dl className="kv">
                <dt>Модель</dt>
                <dd>
                  {draft.file ? (
                    <><span className="mono">{draft.file.name}</span> <span className="muted small">{fileSize(draft.file.size)}</span></>
                  ) : '—'}
                </dd>
                <dt>Материал</dt><dd>{draft.material?.name ?? '—'}</dd>
                <dt>Цвет</dt><dd>{draft.color?.name ?? '—'}</dd>
                <dt>Количество</dt><dd>{draft.quantity}</dd>
                <dt>Качество</dt><dd>{QUALITY_LABELS[draft.printQuality] ?? draft.printQuality}</dd>
                <dt>Заполнение</dt><dd>{draft.infillPercentage}%</dd>
                {draft.postProcessing.length > 0 && (
                  <>
                    <dt>Постобработка</dt>
                    <dd>{draft.postProcessing.map((p) => POST_PROCESSING_LABELS[p] ?? p).join(', ')}</dd>
                  </>
                )}
              </dl>
            </motion.div>

            <motion.div
              className="config-section"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.2, duration: 0.4, ease }}
            >
              <label className="config-label">Комментарий (необязательно)</label>
              <textarea
                className="input-field textarea"
                rows={3}
                maxLength={1000}
                placeholder="Сроки, особые пожелания..."
                value={draft.comment}
                onChange={(e) => setDraft((d) => ({ ...d, comment: e.target.value }))}
              />
            </motion.div>

            <motion.div
              className="flow-buttons"
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: 0.3, duration: 0.4, ease }}
            >
              <motion.button className="btn btn-ghost" onClick={goBack} whileTap={{ scale: 0.97 }}>Назад</motion.button>
              <motion.button
                className="btn btn-primary btn-lg"
                onClick={handleSubmit}
                disabled={submitting || !draft.file || !draft.material || !draft.color}
                whileTap={{ scale: 0.97 }}
              >
                {submitting ? 'Отправка...' : 'Отправить заявку'}
              </motion.button>
            </motion.div>

            <motion.p
              className="page-footer-hint"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ delay: 0.5, duration: 0.6 }}
            >
              Наша команда проверит модель и свяжется с вами в Telegram
            </motion.p>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
}
