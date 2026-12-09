import { ApiError } from './api';

export function Loading() {
  return (
    <div className="center-box" role="status" aria-live="polite">
      <span className="spinner" aria-hidden />
      <span className="muted">Loading…</span>
    </div>
  );
}

export function errorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    if (error.status === 404) return 'Not found.';
    if (error.status === 429) return 'Too many requests. Please wait a minute and try again.';
    return error.message;
  }
  if (error instanceof Error) return error.message;
  return 'Something went wrong.';
}

export function ErrorState({ error, retry }: { error: unknown; retry?: () => void }) {
  return (
    <div className="center-box" role="alert">
      <p className="error-text">{errorMessage(error)}</p>
      {retry ? <button className="btn btn-ghost" onClick={retry}>Try again</button> : null}
    </div>
  );
}
