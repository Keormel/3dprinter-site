import { motion } from 'framer-motion';
import { ApiError } from './api';

const ease = [0.16, 1, 0.3, 1] as const;

export function Loading() {
  return (
    <motion.div
      className="center-box"
      role="status"
      aria-live="polite"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      transition={{ duration: 0.4 }}
    >
      <span className="spinner" aria-hidden />
      <motion.span
        className="muted"
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ delay: 0.2, duration: 0.4, ease }}
      >
        Загрузка...
      </motion.span>
    </motion.div>
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'Не найдено.';
    if (error.status === 429) return 'Слишком много запросов. Подождите минуту.';
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return 'Что-то пошло не так.';
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <motion.div
      className="center-box"
      role="alert"
      initial={{ opacity: 0, scale: 0.95 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ duration: 0.4, ease }}
    >
      <p className="error-text">{errorMessage(error)}</p>
      {retry ? (
        <motion.button
          className="btn btn-ghost"
          onClick={retry}
          whileTap={{ scale: 0.97 }}
        >
          Попробовать снова
        </motion.button>
      ) : null}
    </motion.div>
  );
}
