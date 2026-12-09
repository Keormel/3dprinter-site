/**
 * Thin, typed wrapper around the official Telegram Mini App SDK (telegram-web-app.js, loaded in index.html).
 * The bot token never reaches the browser: the backend verifies `initData` and issues a short-lived session.
 */

interface TelegramWebApp {
  initData: string;
  initDataUnsafe: { user?: { id: number; first_name: string; username?: string }; start_param?: string };
  platform: string;
  colorScheme: 'light' | 'dark';
  ready(): void;
  expand(): void;
  setHeaderColor(color: string): void;
  setBackgroundColor(color: string): void;
  openLink(url: string, options?: { try_instant_view?: boolean }): void;
  openTelegramLink(url: string): void;
  showAlert(message: string, callback?: () => void): void;
  showConfirm(message: string, callback: (ok: boolean) => void): void;
  BackButton: { show(): void; hide(): void; onClick(cb: () => void): void; offClick(cb: () => void): void };
  HapticFeedback?: { notificationOccurred(type: 'error' | 'success' | 'warning'): void; selectionChanged(): void };
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebApp };
  }
}

export const tg: TelegramWebApp | undefined = window.Telegram?.WebApp;

/** True when the page runs inside a Telegram client (initData is only present there). */
export const insideTelegram = Boolean(tg?.initData);

/**
 * initData for authentication. Outside Telegram a developer may provide signed initData via
 * VITE_DEV_INIT_DATA — only in `vite dev`; production builds never read it.
 */
export function getInitData(): string | null {
  if (tg?.initData) return tg.initData;
  if (import.meta.env.DEV && import.meta.env.VITE_DEV_INIT_DATA) return import.meta.env.VITE_DEV_INIT_DATA as string;
  return null;
}

export function initTelegram(): void {
  if (!tg) return;
  tg.ready();
  tg.expand();
  try {
    tg.setHeaderColor('#0a0a0b');
    tg.setBackgroundColor('#0a0a0b');
  } catch {
    /* older clients */
  }
  installOpenShim();
}

/**
 * Wallet SDKs open deep links / universal links with window.open, which Telegram's webviews block.
 * Route them through the Telegram API instead so "Open in wallet" buttons work inside Telegram.
 */
function installOpenShim(): void {
  if (!tg || !insideTelegram) return;
  const original = window.open.bind(window);
  window.open = (url?: string | URL, target?: string, features?: string) => {
    const href = url ? String(url) : '';
    try {
      const parsed = new URL(href, window.location.href);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        if (parsed.hostname === 't.me') tg!.openTelegramLink(parsed.href);
        else tg!.openLink(parsed.href);
        return null;
      }
      if (parsed.protocol === 'tg:') {
        tg!.openTelegramLink(parsed.href);
        return null;
      }
    } catch {
      /* fall through */
    }
    return original(href, target, features);
  };
}

export function haptic(type: 'error' | 'success' | 'warning' | 'select'): void {
  const h = tg?.HapticFeedback;
  if (!h) return;
  if (type === 'select') h.selectionChanged();
  else h.notificationOccurred(type);
}

export function confirmDialog(message: string): Promise<boolean> {
  if (tg && insideTelegram) return new Promise((resolve) => tg!.showConfirm(message, resolve));
  return Promise.resolve(window.confirm(message));
}
