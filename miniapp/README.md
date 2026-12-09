# STRATUM Telegram Mini App

Telegram Mini App for clients of the 3D printing shop: **My Orders** and order details with a tracking timeline. Orders are placed in the bot dialogue. The app talks to the backend in `../server` over HTTPS only.

Stack: Vite · React 19 · TypeScript · TanStack Query · official `telegram-web-app.js`.

## How authentication works

1. Telegram opens the app and passes signed `initData`.
2. The app sends it to `POST /api/v1/telegram/auth/verify`. The backend checks the HMAC signature (made with the bot token) and the data's age, then returns a short-lived session token. The token is kept only in memory.
3. The app can then call `GET /telegram/orders` and `GET /telegram/orders/:id`, which return only the user's own orders.

The bot token never reaches the browser.

## Setup

```bash
cd miniapp
npm ci
cp .env.example .env.local   # fill in VITE_API_URL
npm run dev                  # http://localhost:5174
npm run build                # type-check + production build into dist/
```

| Variable | Required | Description |
|---|---|---|
| `VITE_API_URL` | yes | Backend URL, e.g. `https://api.example.com` |
| `VITE_DEV_INIT_DATA` | dev only | Signed `initData` for opening the app in a normal browser during `npm run dev`. Ignored in production builds. |

Outside Telegram the app shows "Open this app from the Telegram bot". To work locally in a browser, copy `Telegram.WebApp.initData` from a real session into `VITE_DEV_INIT_DATA`. It expires after `TELEGRAM_INIT_DATA_MAX_AGE_SECONDS`.

## Deploy (Vercel)

1. Create a Vercel project with **Root Directory** set to `miniapp`. `vercel.json` already sets the build and security headers.
2. Set the environment variable `VITE_API_URL`.
3. Deploy, then set `MINIAPP_URL=https://<your-miniapp-domain>` on the backend. This allows the app's origin in CORS and makes the bot show the "📱 Open in app" button.
4. In @BotFather, enable the Mini App with the same URL (**Bot Settings → Configure Mini App → Enable Mini App**). You can also set the **Menu Button** to it.

## Routes

- `#/orders`: my orders (default)
- `#/orders/1025`: order details and timeline (the bot's "Open in app" button)
